import { useEffect, useRef, useState } from 'react';
import rafting from '../assets/partner-experiences/ribbon-rafting.webp';
import ziplining from '../assets/partner-experiences/ribbon-ziplining.webp';
import paragliding from '../assets/partner-experiences/ribbon-paragliding.webp';
import safaris from '../assets/partner-experiences/ribbon-safaris.webp';
import kayaking from '../assets/partner-experiences/ribbon-kayaking.webp';
import offRoad from '../assets/partner-experiences/ribbon-off-road.webp';
import trekking from '../assets/partner-experiences/ribbon-trekking.webp';
import paddleboarding from '../assets/partner-experiences/ribbon-paddleboarding.webp';
import rockyTrails from '../assets/partner-experiences/ribbon-rocky-trails.webp';
import mountainHikes from '../assets/partner-experiences/ribbon-mountain-hikes.webp';
import riverZiplining from '../assets/partner-experiences/ribbon-river-ziplining.webp';
import elephantSpotting from '../assets/partner-experiences/ribbon-elephant-spotting.webp';
import coastalKayaking from '../assets/partner-experiences/ribbon-coastal-kayaking.webp';
import scenicParagliding from '../assets/partner-experiences/ribbon-scenic-paragliding.webp';

const topRow = [
  { name: 'Whitewater rafting', target: 'activity-rafting', image: rafting, file: 'Whitewater_Rafting_Surfing.jpg', author: 'Saraivee', license: '4.0' },
  { name: 'Ziplining', target: 'activity-ziplining', image: ziplining, file: 'Zip_Line_Canopy_Tour_Costa_Rica.jpg', author: 'Costaricapro', license: '3.0' },
  { name: 'Kayaking', target: 'activity-kayaking', image: kayaking, file: 'Kayaking_(51125817843).jpg', author: 'Guillaume Bonastre', license: '2.0', licenseType: 'by' },
  { name: 'Paragliding', target: 'activity-paragliding', image: paragliding, file: 'Paragliding_at_Bir,_HP.jpg', author: 'PanWoyteczek and UnpetitproleX (retouching)', license: '4.0' },
  { name: 'Off-road rides', target: 'activity-off-road', image: offRoad, file: 'Offroad_Jeep_05920.JPG', author: '© Nevit Dilmen', license: '3.0' },
  { name: 'Wildlife safaris', target: 'activity-safaris', image: safaris, file: 'Indian_Rhino_Strolling_at_Kaziranga.jpg', author: 'Rohit Sharma', license: '4.0' },
  { name: 'Trekking', target: 'activity-trekking', image: trekking, file: 'Trekkers_On_Himalayas!!.jpg', author: 'Prabeshsdev', license: '4.0' },
];

const bottomRow = [
  { name: 'Stand-up paddleboarding', target: 'activity-rafting', image: paddleboarding, file: 'Stand_up_paddle.jpg', author: 'Maja Mielęcka', license: '4.0' },
  { name: '4×4 trail rides', target: 'activity-off-road', image: rockyTrails, file: 'Jeep_navigating_a_rock_waterfall_on_Pinkham_Canyon_Road_(51162916419).jpg', author: 'Joshua Tree National Park', license: '1.0', licenseType: 'publicdomain/mark' },
  { name: 'Mountain hikes', target: 'activity-trekking', image: mountainHikes, file: 'Hiking_in_the_Himalayas.jpg', author: 'Kai Chongloi', license: '4.0' },
  { name: 'River ziplining', target: 'activity-ziplining', image: riverZiplining, file: 'Zip_line.jpg', author: 'Subhashish Panigrahi', license: '3.0' },
  { name: 'Elephant spotting', target: 'activity-safaris', image: elephantSpotting, file: 'Indian_elephant_with_her_cub.jpg', author: 'Himadrisen', license: '4.0' },
  { name: 'Coastal kayaking', target: 'activity-kayaking', image: coastalKayaking, file: 'Kayaking_in_Ao_Thalane.jpg', author: 'Christophe95', license: '4.0' },
  { name: 'Scenic paragliding', target: 'activity-paragliding', image: scenicParagliding, file: 'Paraglider_in_mountains_of_Chitral.jpg', author: 'Alpha7n', license: '4.0' },
];

const rows = [
  { label: 'Activity photos, top row', photos: topRow },
  { label: 'Activity photos, bottom row', photos: bottomRow },
];

export default function PartnerExperienceRibbon({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(true);
  const Heading = headingLevel === 3 ? 'h3' : 'h2';

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !section.current) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  return <section ref={section} className="partner-experience-ribbon" aria-labelledby="voya-ribbon-title" data-offscreen={!visible}>
    <header className="partner-ribbon-heading">
      <Heading id="voya-ribbon-title">Find your next adventure</Heading>
    </header>
    <div className="partner-ribbon-viewport">
      {rows.map(({ label, photos }) => <div className="partner-ribbon-row" key={label}>
        <div className="partner-ribbon-track">
          {[0, 1, 2].map(copy => <ul className="partner-ribbon-group" role="list" aria-label={label} aria-hidden={copy > 0 || undefined} data-repeat={copy > 0} key={copy}>
            {photos.map(({ name, target, image }) => <li className="partner-ribbon-tile" key={name}>
              <a href={`${import.meta.env.BASE_URL}#${target}`} tabIndex={copy > 0 ? -1 : undefined}>
                <img src={image} alt="" width={960} height={672} loading="lazy" decoding="async" />
                <span>{name}</span>
              </a>
            </li>)}
          </ul>)}
        </div>
      </div>)}
    </div>
    <details className="partner-ribbon-credits">
      <summary>Photo credits</summary>
      <ul>{rows.flatMap(({ photos }) => photos).map(({ file, author, license, licenseType = 'by-sa' }) => {
        const isPublicDomain = licenseType === 'publicdomain/mark';
        const licensePath = isPublicDomain ? licenseType : `licenses/${licenseType}`;
        return <li key={file}>
          <a href={`https://commons.wikimedia.org/wiki/File:${file}`} target="_blank" rel="noreferrer">{file.replace(/_/g, ' ').replace(/\.jpg$/i, '')}</a> by {author} · <a href={`https://creativecommons.org/${licensePath}/${license}/`} target="_blank" rel="noreferrer">{isPublicDomain ? 'Public domain' : `CC ${licenseType.toUpperCase()} ${license}`}</a>
        </li>;
      })}</ul>
      <p>Photos are cropped and colour-adjusted.</p>
    </details>
  </section>;
}
