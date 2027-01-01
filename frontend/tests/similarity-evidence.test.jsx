import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, expect, it} from "vitest";
import SimilarityEvidence from "@/components/SimilarityEvidence";
afterEach(cleanup);

it("shows the reference and both excerpts, with separate paste activity", () => {
  const excerpt = {start_line:3,end_line:4,text:"return seen[index]"};
  render(<SimilarityEvidence report={{version:2,reference_count:2,matched_source:"Algorithm reference",
    highest_similarity_pct:89,spans:[{submission:excerpt,reference:{...excerpt,start_line:7,end_line:8}}],paste_count:1}}/>);
  screen.getByText(/Algorithm reference/);
  expect(screen.getAllByText(excerpt.text)).toHaveLength(2);
  screen.getByText(/Reference · lines 7–8/);
  screen.getByText(/1 recorded paste/);
});
it("does not repeat historical authorship claims", () => {
  render(<SimilarityEvidence report={{matched_source:"Original Synthesis",plagiarism_risk:"clean"}}/>);
  screen.getByText(/older report/);
  expect(screen.queryByText(/Original Synthesis/)).toBeNull();
});
