export default function Loading() {
  return (
    <div className="loading">
      <p role="status">Loading requests…</p>
      <div className="blank" aria-hidden="true" />
    </div>
  );
}
