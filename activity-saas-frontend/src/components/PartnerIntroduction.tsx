import { useEffect, useRef, useState } from 'react';
import munnarVideo from '../assets/partner-experiences/munnar-hero.mp4';
import munnarPoster from '../assets/partner-experiences/munnar-hero-poster.webp';
import PartnerExperienceRibbon from './PartnerExperienceRibbon';

function playVideo(video: HTMLVideoElement) {
  if (!video.hasAttribute('src')) video.src = munnarVideo;
  void video.play().catch(() => {
    // The poster and play control stay available if autoplay is blocked.
  });
}

export default function PartnerIntroduction({ mode }: { mode: 'login' | 'register' }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof window.matchMedia !== 'function') return;

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!motionPreference.matches) playVideo(video);

    const respectReducedMotion = (event: MediaQueryListEvent) => {
      if (event.matches && video.hasAttribute('src')) video.pause();
    };
    motionPreference.addEventListener?.('change', respectReducedMotion);
    return () => motionPreference.removeEventListener?.('change', respectReducedMotion);
  }, []);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) playVideo(video);
    else video.pause();
  }

  return <section className="partner-hero" aria-labelledby="auth-hero-title">
    <div className="partner-hero-media" aria-hidden="true">
      <img src={munnarPoster} alt="" fetchPriority="high" />
      <video ref={videoRef} poster={munnarPoster} preload="none" muted loop playsInline hidden={unavailable}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setUnavailable(true)} />
    </div>
    <div className="partner-hero-copy">
      <h1 id="auth-hero-title">Your experiences,<br />on Voya.</h1>
      <p>Bring your tours, tickets and local experiences to travellers. One partner workspace, from your first listing to your next booking.</p>
      <a className="partner-hero-action" href="#partner-account">
        {mode === 'login' ? 'Go to sign-in' : 'Go to registration'}
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M10 4v11m-5-5 5 5 5-5" /></svg>
      </a>
    </div>
    <div className="partner-hero-caption">
      <div><span>Munnar, Kerala</span><a href="https://www.pexels.com/video/breathtaking-aerial-view-of-lush-munnar-hills-35440607/" target="_blank" rel="noreferrer">Footage by Anil Sharma</a></div>
      {!unavailable && <button type="button" className="partner-hero-playback" onClick={togglePlayback}
        aria-label={playing ? 'Pause background video' : 'Play background video'}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
          {playing ? <path d="M8 5h3v14H8zm5 0h3v14h-3z" /> : <path d="M9 5v14l11-7z" />}
        </svg>
      </button>}
    </div>
  </section>;
}

export function PartnerEntryGuide() {
  return <section className="partner-entry-guide" aria-labelledby="partner-guide-title">
    <div><h2 id="partner-guide-title">A good experience starts with you.</h2><p>You bring the local knowledge. Voya brings your business, listings and bookings together.</p></div>
    <ol className="partner-entry-journey">
      <li><b>Get your business ready</b><span>Create your account, add your business details and complete verification. Save your progress as you go.</span></li>
      <li><b>Make the experience yours</b><span>Add photos, bookable options, prices and availability. Create one listing or bring in a catalogue with bulk upload.</span></li>
      <li><b>Be ready for your guests</b><span>Submit for review, then manage bookings, fulfilment and settlement from your partner workspace.</span></li>
    </ol>
    <PartnerExperienceRibbon />
    <div className="partner-entry-faq"><details><summary>Can I finish my setup later?</summary><p>Yes. Save your onboarding or product draft and return to it from the same account.</p></details><details><summary>When can my experience go live?</summary><p>Your business verification and product review must be approved. Your workspace shows what is ready and what still needs attention.</p></details><details><summary>Can my team manage different outlets?</summary><p>Yes. Owners can manage their outlets together. Team members work with the outlets and permissions assigned to them.</p></details></div>
  </section>;
}

export function PartnerEntryFooter() {
  return <footer className="partner-entry-footer">
    <b>Voya Partner Hub</b>
    <span>Your experiences. Your local expertise.</span>
    <a href="https://dhisoft.in/case-studies/voya-vendor-platform">Built by DHISOFT</a>
  </footer>;
}
