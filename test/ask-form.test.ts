import { describe, expect, it } from "vitest";
import { decodeAskForm, encodeAskForm, sanitizeAskQuestions } from "../src/shared/ask-form";
import { toDialogRequest } from "../src/extension/core/dialog-bridge";

describe("Pi Bridge 问卷编码", () => {
  it("编码后可解出；非法/空问卷返回 null", () => {
    const questions = sanitizeAskQuestions([
      { id: "db", question: "用哪个数据库？", options: [{ label: "SQLite" }, { label: "Postgres", description: "团队已有" }] },
      { id: "note", question: "其它要求", allowOther: true },
    ]);
    expect(questions).toHaveLength(2);
    const title = encodeAskForm(questions);
    expect(decodeAskForm(title)).toEqual(questions);
    expect(decodeAskForm("plain")).toBeNull();
    expect(decodeAskForm(encodeAskForm([]))).toBeNull();
  });

  it("拒绝重复/保留 id 与重复选项 label", () => {
    const questions = sanitizeAskQuestions([
      { id: "a", question: "Q1", options: [{ label: "X" }, { label: "X" }] },
      { id: "a", question: "Q2" },
      { id: "__proto__", question: "Q3" },
    ]);
    expect(questions).toHaveLength(1);
    expect(questions[0]?.options).toHaveLength(1);
  });

  it("input 标题带前缀时升级成 askForm", () => {
    const title = encodeAskForm([{ id: "a", question: "选一个", options: [{ label: "A" }] }]);
    const request = toDialogRequest({ type: "extension_ui_request", id: "ui-1", method: "input", title });
    expect(request?.method).toBe("askForm");
    if (request?.method === "askForm") {
      expect(request.questions[0]?.question).toBe("选一个");
    }
  });
});
