import { expect, it, vi } from "vitest";
import { readDraft, saveDraft, unfinishedDraft, warDraftKey } from "@/lib/editor-drafts";

it("recovers legacy code with blocked storage and stops offering completed drafts", () => {
  const key = warDraftKey("ember","war","b-1","gate");
  vi.spyOn(Storage.prototype,"getItem").mockImplementation(() => { throw Error("blocked"); });
  vi.spyOn(Storage.prototype,"setItem").mockImplementation(() => { throw Error("blocked"); });
  try {
    saveDraft(key,"cpp","unfinished code");
    expect(unfinishedDraft(key)).toEqual({language:"cpp",meta:null});
    expect(readDraft(key,"cpp")).toBe("unfinished code");
    saveDraft(key,"resume",JSON.stringify({submitted:true}));
    expect(unfinishedDraft(key)).toBeNull();
  } finally { vi.restoreAllMocks(); }
});
