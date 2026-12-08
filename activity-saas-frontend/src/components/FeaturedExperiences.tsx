import { featuredExperiences, type FeaturedExperience } from '../content/featuredExperiences';

export default function FeaturedExperiences({ experiences = featuredExperiences }: {
  experiences?: readonly FeaturedExperience[];
}) {
  if (experiences.length === 0) return null;

  return <section id="featured-experiences" className="partner-featured" aria-labelledby="partner-featured-title">
    <h2 id="partner-featured-title">Featured experiences</h2>
    <div className="partner-featured-grid">
      {experiences.slice(0, 6).map(({ id, name, location, duration, price, photo, action }) => {
        const actionLabel = action.kind === 'booking' ? 'Book now' : 'Enquire';
        return <article className="partner-featured-card" key={id} aria-labelledby={`featured-${id}-title`}>
          {photo && <img src={photo.src} alt={photo.alt} width={640} height={400} loading="lazy" decoding="async" />}
          <div className="partner-featured-details">
            <h3 id={`featured-${id}-title`}>{name}</h3>
            <dl>
              <div><dt>Location</dt><dd>{location}</dd></div>
              {duration && <div><dt>Duration</dt><dd>{duration}</dd></div>}
              {price && <div><dt>Price</dt><dd>{price}</dd></div>}
            </dl>
            <a className="partner-featured-action" href={action.href} aria-label={`${actionLabel} · ${name}`}>{actionLabel}</a>
          </div>
        </article>;
      })}
    </div>
  </section>;
}
