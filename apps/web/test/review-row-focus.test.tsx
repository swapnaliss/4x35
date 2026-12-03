// M2-GATE (#49): keyboard focus follows a keyboard move in the review grid, even when a commit
// lands between the move and the row it asked for being rendered. The grid used to clear its
// focus request on whatever row was still focused in such a commit (a record read landing), so
// DOM focus stayed on the decided row while the roving tabindex moved on, and the remaining
// records were never reached by keyboard.
import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { useRowFocus } from "../src/components/review/useRowFocus";

let ask: (i: number) => void = () => {};

function Rows({ indexes }: { indexes: number[] }) {
  const box = useRef<HTMLDivElement>(null);
  ask = useRowFocus(box);
  return (
    <div ref={box}>
      {indexes.map((i) => (
        <div key={i} tabIndex={-1} data-row-index={i}>
          {`row ${i}`}
        </div>
      ))}
    </div>
  );
}

const focusedIndex = () => (document.activeElement as HTMLElement | null)?.dataset.rowIndex;

describe("useRowFocus", () => {
  it("focuses a rendered row at once", () => {
    render(<Rows indexes={[0, 1, 2]} />);
    act(() => ask(1));
    expect(focusedIndex()).toBe("1");
  });

  it("keeps a request for a row not yet rendered through unrelated commits", () => {
    const { rerender } = render(<Rows indexes={[0, 1, 2]} />);
    act(() => ask(0));
    expect(focusedIndex()).toBe("0");
    act(() => ask(5));
    // A commit before the window renders row 5 (a record read landing): focus stays put and the
    // request is not used up on the row that is still focused.
    rerender(<Rows indexes={[0, 1, 2]} />);
    expect(focusedIndex()).toBe("0");
    rerender(<Rows indexes={[3, 4, 5, 6]} />);
    expect(focusedIndex()).toBe("5");
  });

  it("a later request replaces an earlier one", () => {
    const { rerender } = render(<Rows indexes={[0]} />);
    act(() => ask(7));
    act(() => ask(8));
    rerender(<Rows indexes={[7, 8]} />);
    expect(focusedIndex()).toBe("8");
  });
});
