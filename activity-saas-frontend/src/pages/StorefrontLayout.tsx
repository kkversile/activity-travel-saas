import { useId, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { API_BASE } from '../api';
import { money } from '../components/Ui';
import { GuestFeedback, type Feedback } from './GuestFeedback';
import './website-guest.css';

export const storefrontSections = ['activities', 'about', 'contact', 'faq', 'policies'] as const;
export type StorefrontSection = typeof storefrontSections[number];
export const storefrontSectionLabels: Record<StorefrontSection, string> = {
  activities: 'Activities', about: 'About', contact: 'Contact', faq: 'FAQ', policies: 'Policies',
};
export type StorefrontActivity = {
  id: string; name: string; city?: string | null; summary?: string | null; imageId?: string | null;
  price?: number; reviews?: Feedback[]; rating?: string | null;
};
export type StorefrontContent = {
  name: string; tagline: string; about: string; description: string; template: string; colour: string;
  logo?: string; phone?: string; contact?: string; faq?: string; policies?: string;
  placeId?: string; embedKey?: string; heroIntro?: string; heroProductId?: string | null;
  sectionOrder?: StorefrontSection[]; products: StorefrontActivity[];
};
type LayoutProps = {
  site: StorefrontContent; google?: { rating?: number; count?: number } | null;
  canBook?: boolean; testGateway?: string; activeId?: string; preview?: boolean;
  onSelect?: (id: string) => void; renderCheckout?: (item: StorefrontActivity) => ReactNode;
};

const photoUrl = (id: string) => API_BASE + '/files/public/' + encodeURIComponent(id) + '/content';
export function orderedStorefrontSections(order?: StorefrontSection[]) {
  return [...new Set([...(order || []), ...storefrontSections])].filter(section => storefrontSections.includes(section));
}

export default function StorefrontLayout({ site, google, canBook, testGateway, activeId, onSelect, renderCheckout, preview }: LayoutProps) {
  const instance = useId();
  const anchor = (name: string) => preview ? instance + '-' + name : name;
  const template = site.template.toLowerCase();
  const hero = site.products.find(item => item.id === site.heroProductId && item.imageId) || site.products.find(item => item.imageId);
  const heroImage = template !== 'classic' ? hero?.imageId : undefined;
  const cities = new Set(site.products.map(item => item.city).filter(Boolean));
  const destination = cities.size === 1 ? Array.from(cities)[0] : undefined;
  const phone = site.phone?.replace(/\D/g, '');
  const chat = phone && /^[1-9]\d{7,14}$/.test(phone) ? 'https://wa.me/' + phone : undefined;
  const showContact = !!(site.contact?.trim() || chat || site.placeId);
  const sections = orderedStorefrontSections(site.sectionOrder).filter(section =>
    (section !== 'contact' || showContact) && (section !== 'about' || !!site.about.trim()));
  const mapUrl = site.placeId && ('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(site.name) + '&query_place_id=' + encodeURIComponent(site.placeId));

  function jump(event: MouseEvent<HTMLAnchorElement>, name: string) {
    if (preview) {
      event.preventDefault();
      document.getElementById(anchor(name))?.scrollIntoView({ block: 'start' });
    }
  }
  const link = (id: string, label: string, className?: string) =>
    <a key={id} href={'#' + anchor(id)} className={className} onClick={event => jump(event, id)}>{label}</a>;

  function activities() {
    return <section id={anchor('activities')} className="guest-section guest-activities">
      <div className="guest-container">
        <div className="guest-section-header">
          <h2>{destination ? 'Things to do in ' + destination : 'Activities'}</h2>
          {!!site.products.length && <span>{site.products.length} {site.products.length === 1 ? 'experience' : 'experiences'}</span>}
        </div>
        {testGateway && !preview && <p className="guest-test-note">Test checkout · {testGateway}</p>}
        {!site.products.length && <p className="guest-empty">No activities are available right now.</p>}
        <div className={'guest-activities-grid' + (site.products.length === 1 ? ' single' : '')}>
          {site.products.map(item => {
            const expanded = activeId === item.id;
            const cardImage = site.products.length === 1 && item.imageId === heroImage ? null : item.imageId;
            return <article key={item.id} id={anchor('activity-' + item.id)}
              className={'guest-activity' + (expanded ? ' expanded' : '') + (cardImage ? ' has-photo' : '')}>
              <div className="guest-activity-main">
                {cardImage && <img className="guest-activity-image" src={photoUrl(cardImage)} alt="" loading="lazy" />}
                <div className="guest-activity-content">
                  <div className="guest-activity-description">
                  {item.city && <p className="guest-location">{item.city}</p>}
                  <h3>{item.name}</h3>
                  {item.summary && item.summary.trim().toLowerCase() !== item.name.trim().toLowerCase() && <p>{item.summary}</p>}
                  {item.reviews?.length ? <GuestFeedback reviews={item.reviews} /> :
                    item.rating && <span className="guest-rating" aria-label={item.rating + ' out of 5'}>★ {item.rating}</span>}
                  </div>
                  <div className="guest-activity-action">
                    {item.price != null && <p className="guest-price">From <strong>{money(item.price)}</strong></p>}
                    {canBook && (preview ? <span className="guest-button guest-button-primary">Book now</span> :
                      <button type="button" className="guest-button guest-button-primary" aria-expanded={expanded}
                        onClick={() => onSelect?.(item.id)}>{expanded ? 'Close booking' : 'Book now'}</button>)}
                    {!canBook && (showContact ? link('contact', 'Ask about booking', 'guest-button guest-button-outline') :
                      <span className="guest-availability">Online booking unavailable</span>)}
                  </div>
                </div>
              </div>
              {expanded && renderCheckout && <div className="guest-booking">{renderCheckout(item)}</div>}
            </article>;
          })}
        </div>
      </div>
    </section>;
  }

  function information(section: Exclude<StorefrontSection, 'activities'>) {
    const title = { about: 'Meet ' + site.name, contact: 'Get in touch', faq: 'Frequently asked questions', policies: 'Booking policies' }[section];
    return <section key={section} id={anchor(section)} className={'guest-section guest-information guest-' + section}>
      <div className="guest-container guest-details">
        <h2>{title}</h2>
        <div className="guest-detail-content">
          {section === 'about' && <p>{site.about}</p>}
          {section === 'contact' && <>
            {site.contact && <p>{site.contact}</p>}
            {chat && <a className="guest-button guest-button-primary" href={preview ? undefined : chat} rel="noreferrer" target="_blank">Message on WhatsApp</a>}
            {mapUrl && <p><a href={preview ? undefined : mapUrl} target="_blank" rel="noreferrer">
              {google?.rating ? '★ ' + google.rating + ' on Google · ' + google.count + ' reviews' : 'View reviews and map on Google Maps'}</a></p>}
            {site.placeId && site.embedKey && !preview && <iframe title="Google Maps" loading="lazy" referrerPolicy="strict-origin-when-cross-origin"
              src={'https://www.google.com/maps/embed/v1/place?key=' + encodeURIComponent(site.embedKey) + '&q=place_id:' + encodeURIComponent(site.placeId)}/>}
          </>}
          {section === 'faq' && (site.faq ? <p>{site.faq}</p> : <>
            <details open><summary>How do I check availability?</summary>
              <p>{canBook ? 'Choose an activity and date to see available departures. You can review the final price before paying.' :
                showContact ? 'Contact us to ask about available dates and how to book.' : 'Check back when online booking is available.'}</p>
            </details>
            <details><summary>Where can I manage a confirmed booking?</summary><p>Use the link in your booking confirmation.</p></details>
          </>)}
          {section === 'policies' && <>
            {site.policies && <p>{site.policies}</p>}
            <p>{canBook ? 'Cancellation terms are shown for your selected departure before payment. Your confirmation includes a link to manage your booking.' :
              'Cancellation terms depend on the activity and departure. Review the terms before confirming a booking.'}</p>
          </>}
        </div>
      </div>
    </section>;
  }

  return <div className={'guest-viewport' + (preview ? ' guest-preview' : '')}
    style={{ '--site-brand': site.colour } as CSSProperties}>
    <div id={anchor('home')} className={'storefront web-guest storefront-' + template}>
      <header className="guest-head">
        <div className="guest-container guest-nav">
          <a href={'#' + anchor('home')} className="guest-brand" onClick={event => jump(event, 'home')}>
            {site.logo && <img src={site.logo} alt="" />}{site.name}
          </a>
          <nav aria-label="Website">{sections.map(section => link(section, storefrontSectionLabels[section]))}</nav>
        </div>
      </header>
      <section className={'guest-hero' + (heroImage ? ' has-photo' : '')} aria-labelledby={anchor('headline')}>
        <div className="guest-hero-copy">
          <div className="guest-hero-inner">
            {destination && <p className="guest-hero-location">{destination}</p>}
            <h1 id={anchor('headline')}>{site.tagline || site.name}</h1>
            {(site.heroIntro || site.description) && <p className="guest-intro">{site.heroIntro || site.description}</p>}
            {!!site.products.length && link('activities', 'Explore activities', 'guest-button guest-hero-button')}
          </div>
        </div>
        {heroImage && <img className="guest-hero-photo" src={photoUrl(heroImage)} alt="" fetchPriority={preview ? 'auto' : 'high'} />}
      </section>
      {sections.map(section => section === 'activities' ? <div key={section}>{activities()}</div> : information(section))}
      <footer className="guest-footer">
        <div className="guest-container"><strong>{site.name}</strong>
          <nav aria-label="Footer">{sections.map(section => link(section, storefrontSectionLabels[section]))}</nav>
        </div>
      </footer>
    </div>
  </div>;
}
