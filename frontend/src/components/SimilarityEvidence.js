export default function SimilarityEvidence({ report }) {
  if (!report) return null;
  return <section className="practice-diagnostics" aria-label="Similarity evidence">
    <h4>Similarity evidence</h4>
    {report.version !== 2 ? <p>This older report has no comparable code spans.</p> : <>
      <p>{report.reference_count === 0 ? "No reference available for this challenge and language."
        : report.matched_source ? `Matching reference · ${report.matched_source} · ${report.highest_similarity_pct}% token overlap`
        : "No close match found."}</p>
      {report.reference_count > 0 && <small>Compared normalized token sequences against {report.reference_count} same-language {report.reference_count === 1 ? "reference" : "references"}, excluding editor starter code. Matches require runs of at least 8 tokens and 60% combined coverage.</small>}
      {report.spans.map((span,i) => <details key={i}>
        <summary>Match {i+1} · submitted lines {span.submission.start_line}–{span.submission.end_line}</summary>
        {[["Your submission",span.submission],["Reference",span.reference]].map(([label,excerpt]) =>
          <div key={label}><strong>{label} · lines {excerpt.start_line}–{excerpt.end_line}</strong>
            <pre>{excerpt.text}{excerpt.truncated && "…"}</pre></div>)}
      </details>)}
      <p>Editor activity · {report.paste_count == null ? "Paste count unavailable" : `${report.paste_count} recorded paste events`}</p>
    </>}
  </section>;
}
