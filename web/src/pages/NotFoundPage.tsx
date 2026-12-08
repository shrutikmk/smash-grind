import { Link } from "react-router-dom";

export default function NotFoundPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        textAlign: "center",
      }}
    >
      <div>
        <p style={{ letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>
          Smash Grind
        </p>
        <h1 style={{ fontFamily: "var(--font)", letterSpacing: "0.06em" }}>Fighter not found</h1>
        <p>
          <Link to="/" style={{ color: "var(--accent)" }}>
            Back to Smash Grind
          </Link>
        </p>
      </div>
    </main>
  );
}
