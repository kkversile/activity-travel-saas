import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api';
import './admin-locations.css';

const base = '/admin/locations';
const labels = {
  state: 'State / UT',
  category: 'Category',
  source: 'Source',
  addressPrecision: 'Address precision',
  pinType: 'Pin type',
};
type Filter = keyof typeof labels;
type Options = Record<Exclude<Filter, 'state'>, string[]> & {
  states: { state: string; stateCode: string }[];
  count: number;
};
type Location = Record<Filter, string> & {
  id: string;
  name: string;
  aliases: string[];
  address: string;
  locality: string;
  stateCode: string;
  lat: number;
  lon: number;
  sourceUrl: string;
  sourceKey: string;
  license: string;
  wikidataUrl?: string;
  verification: string;
  version: string;
};
type Results = { items: Location[]; total: number; size: number; page: number };
type Panel = { mode: 'view' | 'edit' | 'delete'; row: Location } | { mode: 'create'; row?: undefined };
const fmt = (n: number) => n.toLocaleString('en-IN');
const message = (e: unknown) => (e instanceof Error ? e.message : 'Request failed. Try again.');
const initial = {
  q: '',
  state: '',
  category: '',
  source: '',
  addressPrecision: '',
  pinType: '',
  size: 25,
  page: 1,
};
const fields = Object.keys(labels) as Filter[];

export default function AdminLocations() {
  const [options, setOptions] = useState<Options>();
  const [params, setParams] = useState(initial);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Results>();
  const [panel, setPanel] = useState<Panel>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [optionError, setOptionError] = useState('');
  const [jump, setJump] = useState('1');
  useEffect(() => {
    let live = true;
    setOptionError('');
    api
      .request<Options>(base + '/filters')
      .then((o) => {
        if (live) setOptions(o);
      })
      .catch((e) => {
        if (live) setOptionError(message(e));
      });
    return () => {
      live = false;
    };
  }, [revision]);
  useEffect(() => {
    const timer = setTimeout(
      () => setParams((p) => (p.q === search.trim() ? p : { ...p, page: 1, q: search.trim() })),
      300,
    );
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) query.set(k, String(v));
    setLoading(true);
    setError('');
    api
      .request<Results>(base + '?' + query, { signal: controller.signal })
      .then((r) => {
        if (controller.signal.aborted) return;
        const last = Math.max(1, Math.ceil(r.total / r.size));
        if (r.page > last) {
          setParams((p) => ({ ...p, page: last }));
          return;
        }
        setData(r);
        setJump(String(r.page));
        setLoading(false);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(message(e));
          setLoading(false);
          setData(undefined);
        }
      });
    return () => controller.abort();
  }, [params, revision]);
  const go = (page: number) => setParams((p) => ({ ...p, page }));
  const pages = Math.max(1, Math.ceil((data?.total || 0) / params.size));
  const start = (params.page - 1) * params.size;
  const filtered = !!(search || fields.some((k) => params[k]));
  return (
    <section className="loc" aria-label="Location catalogue">
      <div className="loc-head">
        <div>
          <h2>Location catalogue</h2>
          <span>
            {options
              ? fmt(options.count) +
                ' locations across ' +
                options.states.length +
                ' states and union territories'
              : 'Activity locations'}
          </span>
        </div>
        <button className="loc-primary" disabled={!options} onClick={() => setPanel({ mode: 'create' })}>
          + Add location
        </button>
      </div>
      <div className="loc-card">
        <div className="loc-filters">
          <input
            className="loc-search"
            aria-label="Search locations"
            type="search"
            value={search}
            maxLength={150}
            placeholder="Search by name, alias, address, locality or ID"
            onChange={(e) => setSearch(e.target.value)}
          />
          {fields.map((k) => (
            <label key={k}>
              {labels[k]}
              <select
                value={params[k]}
                onChange={(e) => {
                  const value = e.target.value;
                  setParams((p) => ({ ...p, [k]: value, page: 1 }));
                }}
              >
                <option value="">All</option>
                {(k === 'state' ? options?.states.map((s) => s.state) : options?.[k])?.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
          ))}
          <button
            disabled={!filtered}
            onClick={() => {
              setSearch('');
              setParams({ ...initial, size: params.size });
            }}
          >
            Clear filters
          </button>
        </div>
        {notice && (
          <div role="status" className="loc-msg">
            {notice} <button onClick={() => setNotice('')}>Dismiss</button>
          </div>
        )}
        {(error || optionError) && (
          <div role="alert" className="loc-msg">
            {error || optionError} <button onClick={() => refresh((n) => n + 1)}>Retry</button>
          </div>
        )}
        <div className="loc-bar">
          <span aria-live="polite">
            {loading
              ? 'Loading locations…'
              : data?.total
                ? fmt(start + 1) + '–' + fmt(start + data.items.length) + ' of ' + fmt(data.total)
                : '0 results'}
          </span>
          <label>
            Rows{' '}
            <select
              value={params.size}
              onChange={(e) => {
                const size = Number(e.target.value);
                setParams((p) => ({ ...p, size, page: 1 }));
              }}
            >
              {[10, 25, 50, 100].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              go(Number(jump));
            }}
          >
            <button
              type="button"
              aria-label="Previous page"
              disabled={loading || params.page <= 1}
              onClick={() => go(params.page - 1)}
            >
              ‹
            </button>
            <label>
              Page{' '}
              <input
                aria-label="Page number"
                type="number"
                min={1}
                max={pages}
                required
                value={jump}
                onChange={(e) => setJump(e.target.value)}
              />{' '}
              of {pages}
            </label>
            <button disabled={loading}>Go</button>
            <button
              type="button"
              aria-label="Next page"
              disabled={loading || params.page >= pages}
              onClick={() => go(params.page + 1)}
            >
              ›
            </button>
          </form>
        </div>
        {!loading && data && !data.total && (
          <p className="loc-empty">No locations found. Try another search or clear the filters.</p>
        )}
        {!loading && !!data?.total && (
          <div className="loc-table">
            <table>
              <thead>
                <tr>
                  {['Location', 'Category', 'Locality / State', 'Coordinates', 'Source', 'Actions'].map(
                    (h) => (
                      <th key={h}>{h}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <button className="loc-name" onClick={() => setPanel({ mode: 'view', row })}>
                        {row.name}
                      </button>
                      <small>{row.address}</small>
                    </td>
                    <td>{row.category}</td>
                    <td>
                      {row.locality}
                      <small>{row.state}</small>
                    </td>
                    <td>
                      <a
                        href={
                          'https://www.openstreetmap.org/?mlat=' +
                          row.lat +
                          '&mlon=' +
                          row.lon +
                          '#map=17/' +
                          row.lat +
                          '/' +
                          row.lon
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        {row.lat.toFixed(5)}, {row.lon.toFixed(5)} ↗
                      </a>
                    </td>
                    <td>
                      <a href={row.sourceUrl} target="_blank" rel="noreferrer">
                        {row.source} ↗
                      </a>
                      <small>{row.addressPrecision}</small>
                    </td>
                    <td>
                      <div className="loc-actions">
                        <button onClick={() => setPanel({ mode: 'edit', row })}>Edit</button>
                        <button className="loc-danger" onClick={() => setPanel({ mode: 'delete', row })}>
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {panel && options && (
        <LocationDialog
          key={panel.mode}
          panel={panel}
          options={options}
          close={() => setPanel(undefined)}
          edit={(row) => setPanel({ mode: 'edit', row })}
          saved={(text) => {
            setPanel(undefined);
            setNotice(text);
            refresh((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

function LocationDialog({
  panel,
  options,
  close,
  edit,
  saved,
}: {
  panel: Panel;
  options: Options;
  close: () => void;
  edit: (row: Location) => void;
  saved: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { mode, row } = panel;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [precision, setPrecision] = useState(row?.addressPrecision || 'Admin supplied address');
  const [state, setState] = useState(row?.stateCode || '');
  const states = options.states.some((s) => s.stateCode === 'IN-AR')
    ? options.states
    : [...options.states, { state: 'Arunachal Pradesh', stateCode: 'IN-AR' }];
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const value = (k: string) => String(form.get(k) || '').trim();
    const body =
      mode === 'delete'
        ? undefined
        : JSON.stringify({
            name: value('name'),
            aliases: value('aliases')
              .split(/\r?\n/)
              .map((v) => v.trim())
              .filter(Boolean),
            category: value('category'),
            address: value('address'),
            locality: value('locality'),
            state: states.find((s) => s.stateCode === state)?.state,
            stateCode: state,
            lat: Number(value('lat')),
            lon: Number(value('lon')),
            addressPrecision: precision,
            sourceUrl: value('sourceUrl'),
          });
    setBusy(true);
    setError('');
    try {
      await api.request(base + (row ? '/' + row.id : ''), {
        method: mode === 'delete' ? 'DELETE' : row ? 'PUT' : 'POST',
        headers: row ? { 'If-Match': row.version } : {},
        body,
      });
      saved(mode === 'delete' ? 'Location deleted.' : row ? 'Location updated.' : 'Location added.');
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  function editedAddress() {
    if (precision !== 'Nearby mapped locality') setPrecision('Admin supplied address');
  }
  return (
    <dialog
      className="loc-modal"
      ref={dialog}
      aria-labelledby="loc-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <div className="loc-head">
          <h2 id="loc-title">
            {
              {
                view: 'Location details',
                create: 'Add location',
                edit: 'Edit location',
                delete: 'Delete location?',
              }[mode]
            }
          </h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={close}>
            ×
          </button>
        </div>
        {mode === 'delete' ? (
          <p>
            Remove <strong>{row.name}</strong> in {row.locality}, {row.state} from the shared catalogue and
            vendor search? This cannot be undone. Vendor-saved pins will stay in place.
          </p>
        ) : mode === 'view' ? (
          <dl>
            {Object.entries({
              Location: row.name,
              'Listing ID': row.id,
              Aliases: row.aliases.join(', ') || 'None',
              Category: row.category,
              Address: row.address,
              Precision: row.addressPrecision,
              Locality: row.locality,
              State: row.state + ' (' + row.stateCode + ')',
              Coordinates: row.lat + ', ' + row.lon,
              'Pin type': row.pinType,
              Verification: row.verification,
              'Source ID': row.sourceKey,
              Licence: row.license,
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            <a href={row.sourceUrl} target="_blank" rel="noreferrer">
              View {row.source} source ↗
            </a>{' '}
            {row.wikidataUrl && (
              <a href={row.wikidataUrl} target="_blank" rel="noreferrer">
                Wikidata ↗
              </a>
            )}
          </dl>
        ) : (
          <div className="loc-form">
            <label>
              Location name
              <input name="name" required minLength={2} maxLength={180} defaultValue={row?.name} />
            </label>
            <label>
              Category
              <input name="category" required list="loc-cat" maxLength={100} defaultValue={row?.category} />
            </label>
            <datalist id="loc-cat">
              {options.category.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </datalist>
            <label>
              State / UT
              <select
                required
                value={state}
                onChange={(e) => {
                  setState(e.target.value);
                  editedAddress();
                }}
              >
                <option value="">Select state</option>
                {states.map((s) => (
                  <option key={s.stateCode} value={s.stateCode}>
                    {s.state}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Locality
              <input
                name="locality"
                required
                maxLength={120}
                defaultValue={row?.locality}
                onChange={editedAddress}
              />
            </label>
            <label className="loc-wide">
              Address
              <input
                name="address"
                required
                maxLength={400}
                defaultValue={row?.address}
                onChange={editedAddress}
              />
            </label>
            <label>
              Latitude
              <input
                name="lat"
                type="number"
                required
                min={-90}
                max={90}
                step="any"
                defaultValue={row?.lat}
              />
            </label>
            <label>
              Longitude
              <input
                name="lon"
                type="number"
                required
                min={-180}
                max={180}
                step="any"
                defaultValue={row?.lon}
              />
            </label>
            <label>
              Address precision
              <select value={precision} onChange={(e) => setPrecision(e.target.value)}>
                {[
                  ...new Set([
                    'Admin supplied address',
                    'Nearby mapped locality',
                    ...(row ? [row.addressPrecision] : []),
                  ]),
                ].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Source URL
              <input
                name="sourceUrl"
                type="url"
                required
                pattern="https://.*"
                placeholder="https://"
                readOnly={!!row && row.source !== 'Admin'}
                defaultValue={row?.sourceUrl}
              />
            </label>
            <label className="loc-wide">
              Aliases (one per line)
              <textarea name="aliases" rows={3} defaultValue={row?.aliases.join('\n')} />
            </label>
            <small className="loc-wide">
              Catalogue coordinates do not confirm a guest meeting point. Mark approximate addresses as nearby
              localities.
            </small>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="loc-footer">
          <button type="button" disabled={busy} onClick={close}>
            {mode === 'view' ? 'Close' : 'Cancel'}
          </button>
          {mode === 'view' ? (
            <button className="loc-primary" type="button" onClick={() => edit(row)}>
              Edit
            </button>
          ) : (
            <button
              disabled={busy}
              type="submit"
              className={mode === 'delete' ? 'loc-danger' : 'loc-primary'}
            >
              {busy ? 'Working…' : mode === 'delete' ? 'Delete location' : 'Save location'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
