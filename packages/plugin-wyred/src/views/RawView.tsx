import { useGrip } from '@owebeeone/grip-react';
import { artifactFilename } from '@wyredjs/artifacts';
import { WYRED_ART_RAW, WYRED_DEST_KIND, WYRED_DEST_STEM } from '../grips';

// The raw view (wyred.raw, GrythWyredUiDesignPlan step 1.4): the exact
// emitted bytes + validation errors — the SCHEMA_INVALID landing. Reads its
// destination (Wyred.Dest.Stem/Kind) from the tab context the shell seeded
// via rawTabTaps. THE FENCE, at its bluntest: the <pre> below is the file's
// exact text; invalid gets a banner and the validator's verdict, absent is
// a loud state — never a pretty rendering, never a fabricated default.
export function RawView() {
  const stem = useGrip(WYRED_DEST_STEM);
  const kind = useGrip(WYRED_DEST_KIND);
  // Status, bytes, AND the validator's errors all ride Wyred.Art.Raw (keyed by
  // Dest.Stem+Kind); it resolves to 'absent' with no load when the kind param
  // is invalid, so a bad-kind link never triggers a spurious per-kind fetch.
  const raw = useGrip(WYRED_ART_RAW);

  if (stem === undefined || stem === '' || kind === undefined) {
    return (
      <div className="wyred-raw">
        <div className="wyred-raw-banner is-absent" role="alert">
          <strong>NO DESTINATION</strong> — this window was opened without{' '}
          <code>{'{stem, kind}'}</code> link params. Open it from a census cell.
        </div>
      </div>
    );
  }

  const status = raw?.status ?? 'loading';
  const errors = raw?.errors ?? [];
  return (
    <div className="wyred-raw">
      <header className="wyred-raw-head">
        <span className="wyred-raw-title">{artifactFilename(stem, kind)}</span>
        <span className={`wyred-raw-status is-${status}`}>{status}</span>
      </header>

      {status === 'invalid' && (
        <div className="wyred-raw-banner is-invalid" role="alert">
          <strong>SCHEMA_INVALID</strong> — the bytes below are exactly what was
          emitted; this artifact gets no pretty rendering.
          {errors.length > 0 && (
            <ul className="wyred-raw-errors">
              {errors.map((e, i) => (
                <li key={i}>
                  <code>{e.path}</code> {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {status === 'absent' && (
        <div className="wyred-raw-banner is-absent" role="alert">
          <strong>ABSENT</strong> — {artifactFilename(stem, kind)} was never
          emitted for this set, or could not be read. Absence is data; nothing
          is fabricated.
          {errors.length > 0 && (
            <ul className="wyred-raw-errors">
              {errors.map((e, i) => (
                <li key={i}>
                  <code>{e.path}</code> {e.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {status === 'loading' && <div className="wyred-raw-loading">loading…</div>}

      {raw?.text !== undefined && <pre className="wyred-raw-text">{raw.text}</pre>}
    </div>
  );
}
