import waterSports from '../assets/partner-experiences/explore-water-sports.webp';
import ziplining from '../assets/partner-experiences/explore-ziplining.webp';
import paragliding from '../assets/partner-experiences/explore-paragliding.webp';
import safaris from '../assets/partner-experiences/explore-safaris.webp';

const activityTypes = [
  {
    name: 'Water sports',
    image: waterSports,
    description: 'Ride river rapids or take a slower paddle on calm water.',
    examples: ['Whitewater rafting', 'Kayaking', 'Stand-up paddleboarding'],
  },
  {
    name: 'Ziplining',
    image: ziplining,
    description: 'Glide above the forest canopy and across open valleys.',
    examples: ['Canopy circuits', 'Valley crossings', 'Tandem ziplining'],
  },
  {
    name: 'Paragliding',
    image: paragliding,
    description: 'Take in views of hills, valleys and coastlines from the air.',
    examples: ['Tandem flights', 'Scenic flights', 'Introductory lessons'],
  },
  {
    name: 'Safaris',
    image: safaris,
    description: 'Watch for wildlife in its natural habitat with a local guide.',
    examples: ['Wildlife drives', 'Birdwatching tours', 'Walking safaris'],
  },
];

export default function ActivityExplorer() {
  return <section id="explore-activities" tabIndex={-1} className="partner-activity-explorer" aria-labelledby="activity-explorer-title">
    <h2 id="activity-explorer-title">Explore activities</h2>
    <div className="partner-activity-types">
      {activityTypes.map(({ name, image, description, examples }) => <article className="partner-activity-type" key={name}>
        <img src={image} alt="" width={640} height={360} loading="lazy" decoding="async" />
        <h3>{name}</h3>
        <p>{description}</p>
        <details>
          <summary>See examples<span className="sr-only"> of {name.toLowerCase()}</span></summary>
          <ul>{examples.map(example => <li key={example}>{example}</li>)}</ul>
        </details>
      </article>)}
    </div>
  </section>;
}
