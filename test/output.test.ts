import { beforeEach, describe, expect, it } from "vitest";
import * as vscodeModule from "vscode";
import { createOutputs } from "../src/extension/views/output";

const stub = (vscodeModule as unknown as {
  __stub: { outputChannels: Array<{ name: string; lines: string[] }> };
}).__stub;

describe("createOutputs logPi 行缓冲（T174）", () => {
  beforeEach(() => {
    stub.outputChannels.length = 0;
  });

  it("stderr 片段按行拼接后再打时间戳", () => {
    const outputs = createOutputs();
    outputs.logPi("first line\nsec");
    outputs.logPi("ond line\r\nthird");
    const channel = stub.outputChannels.find((item) => item.name === "Pi Bridge (pi)");
    expect(channel?.lines).toHaveLength(2);
    expect(channel?.lines[0]).toMatch(/^\[[^\]]+\] first line$/);
    expect(channel?.lines[1]).toMatch(/^\[[^\]]+\] second line$/);
    outputs.logPi("\n");
    expect(channel?.lines).toHaveLength(3);
    expect(channel?.lines[2]).toMatch(/^\[[^\]]+\] third$/);
  });
});
