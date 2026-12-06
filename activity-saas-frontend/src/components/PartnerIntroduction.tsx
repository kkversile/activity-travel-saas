import { useEffect, useRef, useState } from 'react';
import activitiesVideo from '../assets/partner-experiences/activities-hero.mp4';
import activitiesPoster from '../assets/partner-experiences/activities-hero-poster.webp';
import PartnerExperienceRibbon from './PartnerExperienceRibbon';

const footageCredits = [
  { activity: 'Paragliding', creator: 'Luiz Valerio Trindade', video: 6876450 },
  { activity: 'Whitewater rafting', creator: 'Ankit Pathak', video: 35763312 },
  { activity: 'Ziplining', creator: 'Yeşim Çolak', video: 33131431 },
  { activity: 'Off-road driving', creator: '23 Audiovisual', video: 35790882 },
  { activity: 'Safari drive', creator: 'Zenia Diamond', video: 29809785 },
  { activity: 'Wildlife', creator: 'Carmen Soler', video: 31131281 },
];

// Change the copy at the midpoint of each dissolve in the 30 fps reel.
const activityScenes = [
  { endFrame: 103, title: 'Go paragliding.', description: 'See hills, valleys and coastlines from a new angle.' },
  { endFrame: 216, title: 'Ride the rapids.', description: 'Explore water sports, from whitewater rafting to calm-water paddles.' },
  { endFrame: 333, title: 'Zipline through the trees.', description: 'Glide above the canopy and across open valleys.' },
  { endFrame: 428, title: 'Take the off-road route.', description: 'Explore rugged trails on an off-road adventure.' },
  { endFrame: 582, title: 'Go on a wildlife safari.', description: 'Head out on a game drive and watch for wildlife in its natural habitat.' },
];

const registrationCopy = {
  title: 'List your activities on Voya.',
  description: 'Bring your experiences to travellers and manage bookings in one place.',
};

function playVideo(video: HTMLVideoElement) {
  if (!video.hasAttribute('src')) video.src = activitiesVideo;
  void video.play().catch(() => {
    // The poster and play control stay available if autoplay is blocked.
  });
}

export default function PartnerIntroduction({ onRegister, onSignIn }: { onRegister?: () => void; onSignIn?: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [sceneIndex, setSceneIndex] = useState(0);
  const copy = onRegister ? activityScenes[sceneIndex] : registrationCopy;

  function syncScene(video: HTMLVideoElement) {
    const frame = video.currentTime * 30;
    const index = activityScenes.findIndex(scene => frame < scene.endFrame);
    setSceneIndex(Math.max(0, index));
  }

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
      <img src={activitiesPoster} alt="" fetchPriority="high" />
      <video ref={videoRef} poster={activitiesPoster} preload="none" muted loop playsInline hidden={unavailable}
        onTimeUpdate={onRegister ? event => syncScene(event.currentTarget) : undefined}
        onSeeked={onRegister ? event => syncScene(event.currentTarget) : undefined}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { setUnavailable(true); setSceneIndex(0); }} />
    </div>
    <div className="partner-hero-copy">
      <h1 id="auth-hero-title">{copy.title}</h1>
      <p>{copy.description}</p>
      <div className="partner-hero-actions">
        {onRegister && <>
          <a className="partner-hero-action partner-hero-explore" href="#explore-activities">
            Explore Activities
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M10 4v11m-5-5 5 5 5-5" /></svg>
          </a>
          <button type="button" className="partner-hero-action partner-hero-action-secondary" onClick={onRegister}>List your activity</button>
        </>}
        {onSignIn ? <button type="button" className="partner-hero-sign-in" aria-haspopup="dialog" aria-controls="partner-account" onClick={onSignIn}>Go to sign-in</button>
          : <a className="partner-hero-action" href="#partner-account">
            Go to registration
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M10 4v11m-5-5 5 5 5-5" /></svg>
          </a>}
      </div>
    </div>
    <div className="partner-hero-caption">
      {!unavailable && <button type="button" className="partner-hero-playback" onClick={togglePlayback}
        aria-label={playing ? 'Pause background video' : 'Play background video'}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
          {playing ? <path d="M8 5h3v14H8zm5 0h3v14h-3z" /> : <path d="M9 5v14l11-7z" />}
        </svg>
      </button>}
    </div>
  </section>;
}

export function PartnerEntryGuide({ includeSlideshow = true }: { includeSlideshow?: boolean }) {
  return <section className="partner-entry-guide" aria-labelledby="partner-guide-title">
    <div><h2 id="partner-guide-title">A good experience starts with you.</h2><p>You bring the local knowledge. Voya brings your business, listings and bookings together.</p></div>
    <ol className="partner-entry-journey">
      <li><b>Get your business ready</b><span>Create your account, add your business details and complete verification. Save your progress as you go.</span></li>
      <li><b>Make the experience yours</b><span>Add photos, bookable options, prices and availability. Create one listing or bring in a catalogue with bulk upload.</span></li>
      <li><b>Be ready for your guests</b><span>Submit for review, then manage bookings, fulfilment and settlement from your partner workspace.</span></li>
    </ol>
    {includeSlideshow && <PartnerExperienceRibbon headingLevel={3} />}
    <div className="partner-entry-faq"><details><summary>Can I finish my setup later?</summary><p>Yes. Save your onboarding or product draft and return to it from the same account.</p></details><details><summary>When can my experience go live?</summary><p>Your business verification and product review must be approved. Your workspace shows what is ready and what still needs attention.</p></details><details><summary>Can my team manage different outlets?</summary><p>Yes. Owners can manage their outlets together. Team members work with the outlets and permissions assigned to them.</p></details></div>
  </section>;
}

export function PartnerEntryFooter() {
  return <footer className="partner-entry-footer">
    <b>Voya Partner Hub</b>
    <span>Your experiences. Your local expertise.</span>
    <details className="partner-footage-credits">
      <summary>Footage credits</summary>
      <ul>{footageCredits.map(({ activity, creator, video }) => <li key={video}>
        <a href={`https://www.pexels.com/video/${video}/`} target="_blank" rel="noreferrer">{activity}</a> by {creator}
      </li>)}</ul>
    </details>
    <a href="https://dhisoft.in/case-studies/voya-vendor-platform">Built by DHISOFT</a>
  </footer>;
}
