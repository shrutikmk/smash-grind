import { Link } from "react-router-dom";
import "./BoxxPage.css";

export default function BoxxPage() {
  return (
    <div className="boxx">
      <header className="boxx__bar">
        <Link className="boxx__back" to="/">
          ← Home
        </Link>
        <div className="boxx__brand">
          <h1>B0XX</h1>
          <p>input lab</p>
        </div>
      </header>

      <main className="boxx__main">
        <section className="placeholder placeholder--boxx">
          <span className="placeholder__mark" aria-hidden="true">
            ▢
          </span>
          <p className="placeholder__kicker">WebHID</p>
          <h2>B0XX input lab</h2>
          <p className="placeholder__body">
            A live box view, take recorder, and stick-plot overlay will live here. For now this is
            just a placeholder.
          </p>
          <p className="placeholder__soon">Placeholder page. Content coming later.</p>
        </section>
      </main>
    </div>
  );
}
