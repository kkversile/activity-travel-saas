import waterSports from '../assets/partner-experiences/explore-water-sports.webp';
import ziplining from '../assets/partner-experiences/explore-ziplining.webp';
import paragliding from '../assets/partner-experiences/explore-paragliding.webp';
import safaris from '../assets/partner-experiences/explore-safaris.webp';

const activityTypes = [
  {
    id: 'activity-rafting',
    name: 'Water sports',
    image: waterSports,
    description: 'Ride river rapids or take a slower paddle on calm water.',
    examples: ['Whitewater rafting', 'Kayaking', 'Stand-up paddleboarding'],
  },
  {
    id: 'activity-ziplining',
    name: 'Ziplining',
    image: ziplining,
    description: 'Glide above the forest canopy and across open valleys.',
    examples: ['Canopy circuits', 'Valley crossings', 'Tandem ziplining'],
  },
  {
    id: 'activity-paragliding',
    name: 'Paragliding',
    image: paragliding,
    description: 'Take in views of hills, valleys and coastlines from the air.',
    examples: ['Tandem flights', 'Scenic flights', 'Introductory lessons'],
  },
  {
    id: 'activity-safaris',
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
      {activityTypes.map(({ id, name, image, description, examples }) => <article id={id} tabIndex={-1} className="partner-activity-type" key={id} aria-labelledby={`${id}-title`}>
        <img src={image} alt="" width={640} height={360} loading="lazy" decoding="async" />
        <h3 id={`${id}-title`}>{name}</h3>
        <p>{description}</p>
        <ul>{examples.map(example => <li key={example}>{example}</li>)}</ul>
      </article>)}
    </div>
  </section>;
}
