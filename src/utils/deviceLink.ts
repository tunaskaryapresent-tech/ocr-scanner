import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import {
  TransferError,
  judgeIncoming,
  packItem,
  storeIncoming,
  type ItemHeader,
  type ItemVerdict,
  type TransferItem,
} from './deviceTransfer';

/**
 * Sends documents and files between the devices of one account.
 * Supabase Realtime only shows who is online and passes on two short connection messages per
 * delivery. The content goes from device to device over an encrypted WebRTC data channel.
 */

/** Lets a device learn its own internet address, so that two networks can reach each other */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];
const GATHER_MS = 3_000;
const CONNECT_MS = 20_000;
const STALL_MS = 30_000;
const CHUNK_BYTES = 64 * 1024;
const READ_BYTES = 1024 * 1024;
const BUFFER_HIGH = 1024 * 1024;
const BUFFER_LOW = 256 * 1024;
const MAX_JOIN_FAILURES = 4;

export interface DeviceProfile {
  deviceId: string;
  name: string;
  detail: string;
  kind: 'phone' | 'computer';
}

/** A device in the list. One device can be online in several tabs; the newest one is used. */
export interface OnlineDevice extends DeviceProfile {
  peerId: string;
}

interface PresenceEntry extends DeviceProfile {
  peerId: string;
  joinedAt: number;
}

export type LinkStatus = 'off' | 'connecting' | 'online' | 'failed';

export interface Transfer {
  id: string;
  direction: 'out' | 'in';
  kind: 'document' | 'file';
  title: string;
  deviceName: string;
  size: number;
  done: number;
  state: 'waiting' | 'active' | 'done' | 'failed';
  /** Why it failed, or a remark about how it ended */
  note?: string;
  auto?: boolean;
  /** A received file, kept so that it can be saved again */
  blob?: Blob;
}

export interface LinkEvents {
  onStatus: (status: LinkStatus) => void;
  onDevices: (devices: OnlineDevice[]) => void;
  onTransfer: (transfer: Transfer) => void;
  /** Runs before a document is compared or stored, so that open changes are saved first */
  beforeIncoming: () => void;
  onReceived: (header: ItemHeader, from: DeviceProfile) => void;
}

interface Signal {
  to: string;
  from: string;
  session: string;
  type: 'offer' | 'answer';
  sdp: string;
}

type ControlMessage =
  | { t: 'item'; header: ItemHeader }
  | ({ t: 'verdict' } & ItemVerdict)
  | { t: 'stored' }
  | { t: 'error'; reason: string };

const randomId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const LOST_MESSAGE = 'Koneksi terputus. Pastikan KlikDo tetap terbuka di kedua perangkat.';

/** One data channel with the messages in order, and an error for whoever waits when it breaks */
class Wire {
  private inbox: (string | ArrayBuffer)[] = [];
  private wake: (() => void) | null = null;
  private broken = false;
  private readonly opened: Promise<void>;

  constructor(
    private readonly pc: RTCPeerConnection,
    private readonly channel: RTCDataChannel,
  ) {
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW;
    channel.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      this.inbox.push(e.data);
      this.wake?.();
    };
    channel.onbufferedamountlow = () => this.wake?.();
    this.opened = new Promise((resolve) => {
      if (channel.readyState === 'open') resolve();
      else channel.onopen = () => resolve();
    });
    const onBroken = () => {
      this.broken = true;
      this.wake?.();
    };
    channel.onclose = onBroken;
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') onBroken();
    });
  }

  async open(): Promise<void> {
    await withTimeout(
      this.opened,
      CONNECT_MS,
      'Kedua jaringan tidak bisa tersambung langsung. Sambungkan HP dan komputer ke WiFi yang sama, lalu coba lagi.',
    );
  }

  private async waitUntil(isReady: () => boolean): Promise<void> {
    while (!isReady()) {
      if (this.broken) throw new TransferError(LOST_MESSAGE);
      await withTimeout(
        new Promise<void>((resolve) => {
          this.wake = resolve;
        }),
        STALL_MS,
        LOST_MESSAGE,
      );
    }
  }

  async receive(): Promise<string | ArrayBuffer> {
    await this.waitUntil(() => this.inbox.length > 0);
    return this.inbox.shift()!;
  }

  async receiveControl(): Promise<ControlMessage> {
    const message = await this.receive();
    if (typeof message !== 'string') throw new TransferError(LOST_MESSAGE);
    const control = JSON.parse(message) as ControlMessage;
    if (control.t === 'error') throw new TransferError(control.reason);
    return control;
  }

  sendControl(message: ControlMessage): void {
    if (this.channel.readyState !== 'open') throw new TransferError(LOST_MESSAGE);
    this.channel.send(JSON.stringify(message));
  }

  async sendBody(body: Blob, onProgress: (sent: number) => void): Promise<void> {
    for (let offset = 0; offset < body.size; offset += READ_BYTES) {
      const part = await body.slice(offset, offset + READ_BYTES).arrayBuffer();
      for (let at = 0; at < part.byteLength; at += CHUNK_BYTES) {
        await this.waitUntil(() => this.channel.bufferedAmount < BUFFER_HIGH);
        if (this.channel.readyState !== 'open') throw new TransferError(LOST_MESSAGE);
        this.channel.send(new Uint8Array(part, at, Math.min(CHUNK_BYTES, part.byteLength - at)));
      }
      onProgress(Math.max(0, offset + part.byteLength - this.channel.bufferedAmount));
    }
  }

  async receiveBody(header: ItemHeader, onProgress: (received: number) => void): Promise<Blob> {
    // Joined into blobs along the way, because browsers can move those out of memory
    const blobs: Blob[] = [];
    let parts: ArrayBuffer[] = [];
    let pending = 0;
    let received = 0;
    while (received < header.size) {
      const chunk = await this.receive();
      if (typeof chunk === 'string') {
        const control = JSON.parse(chunk) as ControlMessage;
        throw new TransferError(control.t === 'error' ? control.reason : LOST_MESSAGE);
      }
      parts.push(chunk);
      pending += chunk.byteLength;
      received += chunk.byteLength;
      if (pending >= READ_BYTES) {
        blobs.push(new Blob(parts));
        parts = [];
        pending = 0;
        onProgress(received);
      }
    }
    if (received !== header.size) throw new TransferError('Isi file tidak lengkap.');
    return new Blob([...blobs, ...parts], { type: header.mime });
  }

  close(): void {
    this.channel.close();
    this.pc.close();
  }
}

function withTimeout<T>(job: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new TransferError(message)), ms);
    job.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

/** Resolves when all addresses are known, so that one message carries them all */
function gatherAddresses(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const timer = window.setTimeout(resolve, GATHER_MS);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState !== 'complete') return;
      window.clearTimeout(timer);
      resolve();
    });
  });
}

function errorText(err: unknown): string {
  if (err instanceof TransferError) return err.message;
  console.error('[klikdo-devices]', err);
  return 'Pengiriman gagal. Coba lagi.';
}

// The library hands out a channel that is still closing if the same one is asked for too soon
let closing: Promise<unknown> = Promise.resolve();

export class DeviceLink {
  private readonly peerId = randomId();
  private channel: RealtimeChannel | null = null;
  private attempt: object | null = null;
  private peers = new Map<string, PresenceEntry>();
  private joinFailures = 0;
  private answers = new Map<string, (sdp: string) => void>();
  private queues = new Map<string, { transfer: Transfer; item: TransferItem }[]>();
  private running = 0;

  constructor(
    private readonly client: SupabaseClient,
    private readonly userId: string,
    private readonly profile: DeviceProfile,
    private readonly events: LinkEvents,
  ) {}

  get isBusy(): boolean {
    return this.running > 0;
  }

  async connect(): Promise<void> {
    if (this.attempt) return;
    const attempt = {};
    this.attempt = attempt;
    this.joinFailures = 0;
    this.events.onStatus('connecting');
    await closing;
    try {
      await this.client.realtime.setAuth();
    } catch {
      // The join below reports the problem
    }
    if (this.attempt !== attempt) return;

    const channel = this.client.channel(`devices:${this.userId}`, {
      config: { private: true, presence: { key: this.peerId } },
    });
    this.channel = channel;
    channel
      .on('presence', { event: 'sync' }, () => this.readPresence(channel))
      .on('broadcast', { event: 'signal' }, ({ payload }) => this.handleSignal(payload as Signal));
    channel.subscribe((status) => {
      if (this.channel !== channel) return;
      if (status === 'SUBSCRIBED') {
        this.joinFailures = 0;
        const entry: PresenceEntry = {
          ...this.profile,
          peerId: this.peerId,
          joinedAt: Date.now(),
        };
        void channel.track(entry);
        this.events.onStatus('online');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        // The library retries by itself, for ever; a server that keeps refusing is left alone
        this.joinFailures++;
        if (this.joinFailures >= MAX_JOIN_FAILURES) this.disconnect('failed');
        else this.events.onStatus('connecting');
      }
    });
  }

  disconnect(status: LinkStatus = 'off'): void {
    const channel = this.channel;
    this.channel = null;
    this.attempt = null;
    this.peers.clear();
    if (channel) closing = this.client.removeChannel(channel).catch(() => undefined);
    this.events.onDevices([]);
    this.events.onStatus(status);
  }

  private readPresence(channel: RealtimeChannel): void {
    if (this.channel !== channel) return;
    const entries = Object.values(channel.presenceState<PresenceEntry>()).flat();
    this.peers = new Map(entries.map((entry) => [entry.peerId, entry]));
    const newest = new Map<string, PresenceEntry>();
    for (const entry of entries) {
      if (entry.deviceId === this.profile.deviceId) continue;
      const other = newest.get(entry.deviceId);
      if (!other || other.joinedAt < entry.joinedAt) newest.set(entry.deviceId, entry);
    }
    this.events.onDevices(
      [...newest.values()]
        .map(({ peerId, deviceId, name, detail, kind }) => ({ peerId, deviceId, name, detail, kind }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.deviceId.localeCompare(b.deviceId)),
    );
  }

  /** Deliveries to one device share a connection and go one after another. Returns their ids. */
  send(device: OnlineDevice, items: TransferItem[]): string[] {
    const added = items.map((item) => {
      const transfer: Transfer = {
        id: randomId(),
        direction: 'out',
        kind: item.kind,
        title: item.title,
        deviceName: device.name,
        size: item.kind === 'file' ? item.file.size : 0,
        done: 0,
        state: 'waiting',
        auto: item.kind === 'document' && item.auto,
      };
      this.events.onTransfer(transfer);
      return { transfer, item };
    });
    const queue = this.queues.get(device.peerId);
    if (queue) {
      queue.push(...added);
    } else {
      this.queues.set(device.peerId, added);
      void this.runQueue(device.peerId, added);
    }
    return added.map(({ transfer }) => transfer.id);
  }

  private async signal(signal: Omit<Signal, 'from'>): Promise<void> {
    if (!this.channel) throw new TransferError('Perangkat ini sedang tidak online.');
    const payload: Signal = { ...signal, from: this.peerId };
    const result = await this.channel.send({ type: 'broadcast', event: 'signal', payload });
    if (result !== 'ok') throw new TransferError('Perangkat ini sedang tidak online.');
  }

  private handleSignal(signal: Signal): void {
    if (signal.to !== this.peerId) return;
    if (signal.type === 'answer') this.answers.get(signal.session)?.(signal.sdp);
    else void this.runIncoming(signal);
  }

  private async dial(peerId: string): Promise<Wire> {
    const session = randomId();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    try {
      const wire = new Wire(pc, pc.createDataChannel('klikdo'));
      await pc.setLocalDescription();
      await gatherAddresses(pc);
      const answered = new Promise<string>((resolve) => this.answers.set(session, resolve));
      await this.signal({ to: peerId, session, type: 'offer', sdp: pc.localDescription!.sdp });
      const sdp = await withTimeout(
        answered,
        CONNECT_MS,
        'Perangkat tujuan tidak menjawab. Buka KlikDo di sana, lalu coba lagi.',
      );
      await pc.setRemoteDescription({ type: 'answer', sdp });
      await wire.open();
      return wire;
    } catch (err) {
      pc.close();
      throw err;
    } finally {
      this.answers.delete(session);
    }
  }

  private async runQueue(
    peerId: string,
    queue: { transfer: Transfer; item: TransferItem }[],
  ): Promise<void> {
    this.running++;
    let wire: Wire | null = null;
    try {
      while (queue.length > 0) {
        const { transfer, item } = queue[0];
        let isDialing = false;
        const update = (change: Partial<Transfer>) => {
          Object.assign(transfer, change);
          this.events.onTransfer({ ...transfer });
        };
        try {
          const { header, body } = await packItem(item);
          update({ state: 'active', size: header.size, title: header.title });
          if (!wire) {
            isDialing = true;
            wire = await this.dial(peerId);
            isDialing = false;
          }
          wire.sendControl({ t: 'item', header });
          const answer = await wire.receiveControl();
          if (answer.t !== 'verdict') throw new TransferError(LOST_MESSAGE);
          if (answer.verdict === 'refuse') {
            update({ state: 'failed', note: answer.reason });
          } else if (answer.verdict === 'have') {
            update({ state: 'done', done: header.size, note: 'Sudah ada di perangkat itu' });
          } else {
            await wire.sendBody(body, (done) => update({ done }));
            await wire.receiveControl();
            update({ state: 'done', done: header.size });
          }
        } catch (err) {
          const note = errorText(err);
          update({ state: 'failed', note });
          wire?.close();
          wire = null;
          // Without a connection the rest would only wait for the same outcome one by one
          if (isDialing || !this.peers.has(peerId)) {
            for (const rest of queue.splice(1)) {
              this.events.onTransfer({ ...rest.transfer, state: 'failed', note });
            }
          }
        }
        queue.shift();
      }
    } finally {
      this.queues.delete(peerId);
      this.running--;
      wire?.close();
    }
  }

  private async runIncoming(offer: Signal): Promise<void> {
    const from = this.peers.get(offer.from);
    if (!from) return;
    this.running++;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    let wire: Wire | null = null;
    let transfer: Transfer | null = null;
    const update = (change: Partial<Transfer>) => {
      if (!transfer) return;
      transfer = { ...transfer, ...change };
      this.events.onTransfer(transfer);
    };
    try {
      const arrived = new Promise<Wire>((resolve) => {
        pc.ondatachannel = (e) => resolve(new Wire(pc, e.channel));
      });
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      await pc.setLocalDescription();
      await gatherAddresses(pc);
      await this.signal({
        to: offer.from,
        session: offer.session,
        type: 'answer',
        sdp: pc.localDescription!.sdp,
      });
      wire = await withTimeout(arrived, CONNECT_MS, LOST_MESSAGE);
      await wire.open();

      for (;;) {
        // The sender closes the connection after its last item
        const message = await wire.receiveControl();
        if (message.t !== 'item') throw new TransferError(LOST_MESSAGE);
        const { header } = message;
        this.events.beforeIncoming();
        const verdict = await judgeIncoming(header);
        if (verdict.verdict !== 'send') {
          wire.sendControl({ t: 'verdict', ...verdict });
          continue;
        }
        transfer = {
          id: randomId(),
          direction: 'in',
          kind: header.kind,
          title: header.title,
          deviceName: from.name,
          size: header.size,
          done: 0,
          state: 'active',
        };
        update({});
        wire.sendControl({ t: 'verdict', ...verdict });
        const body = await wire.receiveBody(header, (done) => update({ done }));
        this.events.beforeIncoming();
        await storeIncoming(header, body);
        wire.sendControl({ t: 'stored' });
        update({
          state: 'done',
          done: header.size,
          blob: header.kind === 'file' ? body : undefined,
        });
        transfer = null;
        this.events.onReceived(header, from);
      }
    } catch (err) {
      // Between two items this is the normal end of the connection
      if (transfer) {
        const note = errorText(err);
        update({ state: 'failed', note });
        try {
          wire?.sendControl({ t: 'error', reason: `Gagal disimpan di perangkat itu. ${note}` });
          // Gives the message time to leave before the connection closes
          await new Promise((resolve) => window.setTimeout(resolve, 500));
        } catch {
          // The other side notices the closed connection
        }
      }
    } finally {
      this.running--;
      if (wire) wire.close();
      else pc.close();
    }
  }
}
