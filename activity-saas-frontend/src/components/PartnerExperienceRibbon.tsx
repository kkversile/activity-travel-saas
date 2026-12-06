import { useEffect, useRef, useState } from 'react';
import rafting from '../assets/partner-experiences/ribbon-rafting.webp';
import ziplining from '../assets/partner-experiences/ribbon-ziplining.webp';
import paragliding from '../assets/partner-experiences/ribbon-paragliding.webp';
import safaris from '../assets/partner-experiences/ribbon-safaris.webp';
import kayaking from '../assets/partner-experiences/ribbon-kayaking.webp';
import offRoad from '../assets/partner-experiences/ribbon-off-road.webp';
import trekking from '../assets/partner-experiences/ribbon-trekking.webp';

const slides = [
  { name: 'Whitewater rafting', target: 'activity-rafting', image: rafting, file: 'Whitewater_Rafting_Surfing.jpg', author: 'Saraivee', license: '4.0' },
  { name: 'Ziplining', target: 'activity-ziplining', image: ziplining, file: 'Zip_Line_Canopy_Tour_Costa_Rica.jpg', author: 'Costaricapro', license: '3.0' },
  { name: 'Kayaking', target: 'activity-kayaking', image: kayaking, file: 'Kayaking_(51125817843).jpg', author: 'Guillaume Bonastre', license: '2.0', licenseType: 'by' },
  { name: 'Paragliding', target: 'activity-paragliding', image: paragliding, file: 'Paragliding_at_Bir,_HP.jpg', author: 'PanWoyteczek and UnpetitproleX (retouching)', license: '4.0' },
  { name: 'Off-road rides', target: 'activity-off-road', image: offRoad, file: 'Offroad_Jeep_05920.JPG', author: '© Nevit Dilmen', license: '3.0' },
  { name: 'Wildlife safaris', target: 'activity-safaris', image: safaris, file: 'Indian_Rhino_Strolling_at_Kaziranga.jpg', author: 'Rohit Sharma', license: '4.0' },
  { name: 'Trekking', target: 'activity-trekking', image: trekking, file: 'Trekkers_On_Himalayas!!.jpg', author: 'Prabeshsdev', license: '4.0' },
];

const rows = [slides, [...slides.slice(3), ...slides.slice(0, 3)]];

export default function PartnerExperienceRibbon() {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !section.current) return;
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);

  return <section ref={section} className="partner-experience-ribbon" aria-labelledby="voya-ribbon-title" data-offscreen={!visible}>
    <header className="partner-ribbon-heading">
      <h3 id="voya-ribbon-title">Find your next adventure</h3>
    </header>
    <div className="partner-ribbon-viewport">
      {rows.map((row, rowIndex) => <div className="partner-ribbon-row" data-repeat={rowIndex === 1} key={row[0].target}>
        <div className="partner-ribbon-track">
          {[false, true].map(copy => {
            const isRepeat = rowIndex !== 0 || copy;
            return <ul className="partner-ribbon-group" role="list" aria-label="Activity photos" aria-hidden={isRepeat || undefined} data-repeat={copy} key={String(copy)}>
              {row.map(({ name, target, image }) => <li className="partner-ribbon-tile" key={target}>
                <a href={`${import.meta.env.BASE_URL}#${target}`} tabIndex={isRepeat ? -1 : undefined}>
                  <img src={image} alt="" width={960} height={672} loading="lazy" decoding="async" />
                  <span>{name}</span>
                </a>
              </li>)}
            </ul>;
          })}
        </div>
      </div>)}
    </div>
    <details className="partner-ribbon-credits">
      <summary>Photo credits</summary>
      <ul>{slides.map(({ file, author, license, licenseType = 'by-sa' }) => <li key={file}>
        <a href={`https://commons.wikimedia.org/wiki/File:${file}`} target="_blank" rel="noreferrer">{file.replace(/_/g, ' ').replace(/\.jpg$/i, '')}</a> by {author} · <a href={`https://creativecommons.org/licenses/${licenseType}/${license}/`} target="_blank" rel="noreferrer">CC {licenseType.toUpperCase()} {license}</a>
      </li>)}</ul>
      <p>Photos are cropped and colour-adjusted.</p>
    </details>
  </section>;
}
