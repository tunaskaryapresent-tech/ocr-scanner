import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import convertImage from '../assets/pro-convert.webp';
import eraserImage from '../assets/pro-eraser.webp';
import { fetchPaymentReady } from '../utils/authAndBilling';
import { useBackButton } from '../utils/backButton';
import { FREE_MONTHLY_LIMIT, PAYMENT_CONFIG, formatRupiah } from '../utils/licenseManager';

const SLIDES = [
  {
    image: eraserImage,
    alt: 'Lembar soal penuh coretan, dan lembar yang sama setelah coretannya dihapus',
    title: 'Coretan hilang, soal bersih lagi',
    text: 'Hapus jawaban dan nilai dari lembar soal, lalu cetak ulang untuk latihan.',
  },
  {
    image: convertImage,
    alt: 'Hasil scan sebagai file Word, file Excel, dan kartu identitas di kertas A4',
    title: 'Scan jadi Word, Excel, dan KTP A4',
    text: 'Tidak perlu mengetik ulang. Semua alat PDF juga ikut terbuka.',
  },
];
const LAST = SLIDES.length - 1;
const SWIPE_PX = 45;

/** Fetched during the first screen, so the pictures are there when the promo opens */
export function preloadProPromo(): void {
  for (const { image } of SLIDES) new Image().src = image;
}

interface ProPromoViewProps {
  onFinish: () => void;
  onOpenPlans: () => void;
}

/** Two Pro pictures for new users, shown once before the home screen and always skippable */
export function ProPromoView({ onFinish, onOpenPlans }: ProPromoViewProps) {
  const [index, setIndex] = useState(0);
  const [canBuy, setCanBuy] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let isActive = true;
    void fetchPaymentReady().then((ready) => {
      if (isActive) setCanBuy(ready);
    });
    return () => {
      isActive = false;
    };
  }, []);

  useBackButton(true, () => (index > 0 ? setIndex(index - 1) : onFinish()));

  return (
    <main
      className="kd-promo"
      aria-label="Kenalan dengan KlikDo Pro"
      onTouchStart={(e) => {
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return;
        setIndex((i) => Math.min(LAST, Math.max(0, i + (dx < 0 ? 1 : -1))));
      }}
    >
      <div className="kd-promo-top">
        <span className="kd-promo-badge">KlikDo Pro</span>
        <button type="button" className="kd-promo-skip" onClick={onFinish}>
          Lewati
        </button>
      </div>

      <div className="kd-promo-window">
        <div className="kd-promo-track" style={{ transform: `translateX(-${index * 100}%)` }}>
          {SLIDES.map((slide, i) => (
            <section key={slide.title} className="kd-promo-slide" inert={i !== index}>
              <img src={slide.image} alt={slide.alt} width={800} height={720} />
              <div className="kd-promo-copy">
                <h1>{slide.title}</h1>
                <p>{slide.text}</p>
                {i === LAST && (
                  <>
                    <ul>
                      <li>
                        <Check size={16} strokeWidth={3} />
                        <span>Dokumen tanpa batas (gratis: {FREE_MONTHLY_LIMIT} per bulan)</span>
                      </li>
                      <li>
                        <Check size={16} strokeWidth={3} />
                        <span>Selalu HD tanpa watermark</span>
                      </li>
                    </ul>
                    <p className="kd-promo-price">
                      {canBuy ? 'Mulai ' : 'Segera hadir, mulai '}
                      <strong>{formatRupiah(PAYMENT_CONFIG.monthlyPrice)}/bulan</strong>
                    </p>
                  </>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className="kd-promo-actions">
        <div className="kd-promo-dots" role="img" aria-label={`Gambar ${index + 1} dari ${SLIDES.length}`}>
          {SLIDES.map((slide, i) => (
            <span key={slide.title} className={i === index ? 'active' : ''} />
          ))}
        </div>
        {index < LAST ? (
          <button type="button" className="kd-promo-main" onClick={() => setIndex(index + 1)}>
            Lanjut
          </button>
        ) : canBuy ? (
          <>
            <button type="button" className="kd-promo-main" onClick={onOpenPlans}>
              Lihat Paket Pro
            </button>
            <button type="button" className="kd-promo-second" onClick={onFinish}>
              Mulai gratis dulu
            </button>
          </>
        ) : (
          <button type="button" className="kd-promo-main" onClick={onFinish}>
            Mulai pakai gratis
          </button>
        )}
      </div>
    </main>
  );
}
