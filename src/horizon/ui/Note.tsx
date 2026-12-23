import { useEffect, useRef, useState } from 'react';
import { noteMs, useHorizon } from '../store';

/** One line said to the person, gone after a moment. */
export function Note() {
  const note = useHorizon((s) => s.note);
  // What was said before this was on screen stays said.
  const old = useRef(note);
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!note || note === old.current) return;
    setOn(true);
    const timer = setTimeout(() => setOn(false), noteMs(note.text));
    return () => clearTimeout(timer);
  }, [note]);

  return (
    <div role="status" dir="auto" className="hz-note" data-on={on || undefined}>
      {note?.text}
    </div>
  );
}
