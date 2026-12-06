import { MINIMUM_AGE } from "../../backend/age/gate.ts";
import AgeGateError from "./AgeGateError";
import CurrentPath from "./CurrentPath";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The 21+ gate shown over shop pages until the visitor enters a date of birth
 * showing they're 21 or older. (A full date of birth, not a yes/no click, is
 * what carriers and payment processors expect from age-restricted sites.)
 */
export default function AgeGate() {
  const thisYear = new Date().getFullYear();
  return (
    <div className="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-gate-title" aria-describedby="age-gate-copy">
      <form className="age-gate__card" method="post" action="/api/age">
        <CurrentPath />
        <img src="/man-logo-mark.svg" alt="" width="72" height="72" />
        <p className="age-gate__eyebrow">La Buena Smoke &amp; Vape · North Austin</p>
        <h1 id="age-gate-title">{`You must be ${MINIMUM_AGE} or older`}</h1>
        <p id="age-gate-copy">
          {`This site sells tobacco, vape and hemp products to adults ${MINIMUM_AGE} and over only. Enter your date of birth to continue.`}
        </p>
        <AgeGateError />
        <fieldset className="age-gate__dob">
          <legend className="sr-only">Date of birth</legend>
          <label>
            Month
            <select name="month" required defaultValue="" autoFocus>
              <option value="" disabled>Month</option>
              {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
            </select>
          </label>
          <label>
            Day
            <input name="day" inputMode="numeric" pattern="[0-9]*" maxLength={2} required placeholder="DD" autoComplete="bday-day" />
          </label>
          <label>
            Year
            <input name="year" inputMode="numeric" pattern="[0-9]*" maxLength={4} required placeholder="YYYY" autoComplete="bday-year" min={1900} max={thisYear} />
          </label>
        </fieldset>
        <div className="age-gate__actions">
          <button className="button button--primary" type="submit">Enter</button>
        </div>
        <small>We don’t store your date of birth; we remember on this device for 30 days that you’re 21+. A valid photo ID is required for every purchase. <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></small>
      </form>
    </div>
  );
}
