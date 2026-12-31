import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../utils/errorReporter';

/** Shows a way back instead of an empty white page when a screen breaks */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    reportError(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="kd-crash" role="alert">
        <h1>KlikDo berhenti sebentar</h1>
        <p>Ada bagian yang gagal dimuat. Dokumen yang sudah tersimpan tetap aman di perangkat Anda.</p>
        <button type="button" className="kd-btn kd-btn-primary" onClick={() => window.location.reload()}>
          Muat Ulang KlikDo
        </button>
      </main>
    );
  }
}
