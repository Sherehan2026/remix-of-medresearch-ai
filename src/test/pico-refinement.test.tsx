import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PicoRefinement } from "@/components/PicoRefinement";

const mocks = vi.hoisted(() => ({
  refine: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: () => mocks.refine,
}));

vi.mock("@/lib/pico.functions", () => ({
  refinePico: vi.fn(),
}));

afterEach(() => {
  cleanup();
  mocks.refine.mockReset();
});

describe("PICO refinement request lifecycle", () => {
  it("aborts the in-flight server request when the component unmounts", async () => {
    let requestSignal: AbortSignal | undefined;
    mocks.refine.mockImplementation(
      (_input: unknown, options: { signal?: AbortSignal }) => {
        requestSignal = options.signal;
        return new Promise(() => {});
      },
    );

    const { unmount } = render(<PicoRefinement question="" onUseObjectives={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Draft PICO question"), {
      target: { value: "A sufficiently detailed PICO research question" },
    });
    fireEvent.click(screen.getByRole("button", { name: /suggest question & objectives/i }));

    expect(requestSignal).toBeDefined();
    expect(requestSignal?.aborted).toBe(false);

    unmount();

    expect(requestSignal?.aborted).toBe(true);
  });
});
