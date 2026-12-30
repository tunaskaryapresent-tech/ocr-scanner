import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import convertImage from '../assets/pro-convert.webp';
import eraserImage from '../assets/pro-eraser.webp';
import { fetchPaymentReady } from '../utils/authAndBilling';
import { useBackButton } from '../utils/backButton';
import { loadProPopupTurn, saveProPopupTurn } from '../utils/banners';
import { findHoliday } from '../utils/holidays';
import { PAYMENT_CONFIG, formatRupiah } from '../utils/licenseManager';
import { HolidayArt } from './HolidayArt';

const OFFERS = [
  {
    image: convertImage,
    title: 'Scan jadi Word dan Excel',
    text: 'Dokumen tanpa batas, semua alat PDF, dan hasil HD tanpa watermark.',
  },
  {
    image: eraserImage,
    title: 'Coretan hilang, soal bersih lagi',
    text: 'Hapus jawaban dan nilai dari lembar soal, lalu cetak ulang untuk latihan.',
  },
];

interface ProPopupProps {
  onClose: () => void;
  onOpenPlans: () => void;
  /** The two Pro pictures, for as long as Pro cannot be bought */
  onOpenFeatures: () => void;
}

/** Pro offer over the home screen each time a free user opens the app, with a greeting on holidays */
export function ProPopup({ onClose, onOpenPlans, onOpenFeatures }: ProPopupProps) {
  const [holiday] = useState(() => findHoliday(new Date()));
  const [turn] = useState(loadProPopupTurn);
  const [canBuy, setCanBuy] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const offer = OFFERS[turn % OFFERS.length];

  useEffect(() => {
    saveProPopupTurn(turn + 1);
    cardRef.current?.focus({ preventScroll: true });
    let isActive = true;
    void fetchPaymentReady().then((ready) => {
      if (isActive) setCanBuy(ready);
    });
    return () => {
      isActive = false;
    };
  }, [turn]);

  useBackButton(true, onClose);

  return (
    <div className="kd-pop-backdrop" onClick={onClose}>
      <div
        ref={cardRef}
        className="kd-pop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kd-pop-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <button type="button" className="kd-pop-close" aria-label="Tutup" onClick={onClose}>
          <X size={22} strokeWidth={2.6} />
        </button>
        <div className={`kd-pop-art ${holiday ? 'is-holiday' : ''}`}>
          <span className="kd-promo-badge">KlikDo Pro</span>
          {holiday ? (
            <HolidayArt kind={holiday.art} />
          ) : (
            <img src={offer.image} alt="" width={800} height={720} />
          )}
        </div>
        <div className="kd-pop-body">
          <h2 id="kd-pop-title">{holiday ? holiday.title : offer.title}</h2>
          <p>{holiday ? holiday.wish : offer.text}</p>
          {holiday && (
            <p className="kd-pop-pitch">
              Dengan KlikDo Pro: dokumen tanpa batas, jadi Word dan Excel, tanpa watermark.
            </p>
          )}
          <p className="kd-pop-price">
            {canBuy ? 'Mulai ' : 'Segera hadir, mulai '}
            <strong>{formatRupiah(PAYMENT_CONFIG.monthlyPrice)}/bulan</strong>
          </p>
          <div className="kd-pop-actions">
            <button
              type="button"
              className="kd-pop-main"
              onClick={canBuy ? onOpenPlans : onOpenFeatures}
            >
              {canBuy ? 'Lihat Paket Pro' : 'Lihat fitur Pro'}
            </button>
            <button type="button" className="kd-pop-later" onClick={onClose}>
              Nanti saja
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
