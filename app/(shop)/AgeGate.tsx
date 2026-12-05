import { MINIMUM_AGE } from "../../backend/age/gate.ts";
import CurrentPath from "./CurrentPath";

/** The 21+ prompt shown over shop pages until the visitor confirms their age. */
export default function AgeGate() {
  return (
    <div className="age-gate" role="dialog" aria-modal="true" aria-labelledby="age-gate-title" aria-describedby="age-gate-copy">
      <form className="age-gate__card" method="post" action="/api/age">
        <CurrentPath />
        <img src="/man-logo-mark.svg" alt="" width="72" height="72" />
        <p className="age-gate__eyebrow"># Smoke Shop · North Austin</p>
        <h1 id="age-gate-title">{`Are you ${MINIMUM_AGE} or older?`}</h1>
        <p id="age-gate-copy">
          {`This site sells tobacco, vape and hemp products to adults ${MINIMUM_AGE} and over only. Please confirm your age to continue.`}
        </p>
        <div className="age-gate__actions">
          <button className="button button--primary" type="submit" name="answer" value="yes" autoFocus>
            {`Yes, I’m ${MINIMUM_AGE} or older`}
          </button>
          <button className="button button--glass" type="submit" name="answer" value="no">
            {`No, I’m under ${MINIMUM_AGE}`}
          </button>
        </div>
        <small>We’ll remember your answer on this device for 30 days. A valid photo ID is required for every purchase.</small>
      </form>
    </div>
  );
}
