import { useEffect, useRef, useState } from "react";
import { api, type Book, errorMessage, type ListItem } from "../../api";
import { bump, collapse, fly } from "../../motion";
import { useData } from "../../useData";
import { Cover } from "./Book";

type Step = "intro" | "compare" | "ranked" | "leaving";

// Celebrates a finished book: its cover is tossed up into a card, then a few
// "which did you like more?" match-ups place it on the read list and it can be
// reviewed. Closing tosses the cover to wherever `land` says it now lives.
export function Finished({
  book,
  from,
  leaving,
  land,
  onClose,
}: {
  book: Pick<ListItem, "book_id" | "title" | "author" | "cover_url">;
  // The cover it's tossed up from, and the row that's emptied by finishing it.
  from: HTMLElement | null;
  leaving?: HTMLElement | null;
  // Shows the book where it now lives and returns its cover there.
  land: () => Promise<HTMLElement | null>;
  onClose: () => void;
}) {
  const { data } = useData<{ books: Book[] }>("/api/me/books");
  const [step, setStep] = useState<Step>("intro");
  const [ready, setReady] = useState(false);
  const [lo, setLo] = useState(0);
  const [hi, setHi] = useState<number | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [picked, setPicked] = useState<"new" | "old" | null>(null);
  const [asked, setAsked] = useState(0);
  const [review, setReview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const hero = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const done = useRef(false);

  const ranked = data?.books.filter((b) => b.book_id !== book.book_id) ?? null;
  const saved = data?.books.find((b) => b.book_id === book.book_id)?.review ?? "";
  const text = review ?? saved;

  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once, on opening
  useEffect(() => {
    const slot = hero.current;
    if (!slot) return;
    if (leaving) collapse(leaving, 180);
    const tossed = from
      ? fly(from, slot.getBoundingClientRect(), { duration: 800, lift: 180, spin: -14 })
      : Promise.resolve();
    if (from && leaving) from.style.visibility = "hidden";
    tossed.then(() => {
      slot.classList.add("shown");
      bump(slot, "landed");
      setReady(true);
      start.current?.focus();
    });
  }, []);

  async function close(save?: { rank: number; review: string }) {
    if (done.current) return;
    done.current = true;
    setError("");
    if (save) {
      try {
        const body = { rank: save.rank + 1, ...(save.review !== saved && { review: save.review }) };
        await api(`/api/me/books/${book.book_id}`, { method: "PATCH", body: JSON.stringify(body) });
      } catch (e) {
        done.current = false;
        setError(errorMessage(e));
        return;
      }
    }
    setStep("leaving");
    const slot = hero.current;
    const target = await land();
    if (slot && target) {
      slot.classList.remove("shown");
      target.style.visibility = "hidden";
      await fly(slot, target.getBoundingClientRect(), { duration: 650, lift: 70, spin: 10 });
      target.style.visibility = "";
      bump(target, "landed");
    }
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const top = hi ?? ranked?.length ?? 0;
  const mid = Math.floor((lo + top) / 2);
  const other = ranked?.[mid];
  const rounds = Math.max(1, Math.ceil(Math.log2((ranked?.length ?? 0) + 1)));

  function startRanking() {
    if (!ranked?.length) {
      setRank(0);
      setStep("ranked");
    } else setStep("compare");
  }

  function pick(which: "new" | "old" | "tie") {
    if (picked) return;
    let nlo = lo;
    let nhi = top;
    if (which === "new") nhi = mid;
    else if (which === "old") nlo = mid + 1;
    else nlo = nhi = mid;
    const next = () => {
      setPicked(null);
      setAsked((a) => a + 1);
      if (nlo >= nhi) {
        setRank(nlo);
        setStep("ranked");
      } else {
        setLo(nlo);
        setHi(nhi);
      }
    };
    if (which === "tie") return next();
    // Long enough to see which one won.
    setPicked(which);
    setTimeout(next, 520);
  }

  return (
    <div className={`modal-overlay finished-overlay${step === "leaving" ? " leaving" : ""}`}>
      <div className="modal finished" role="dialog" aria-modal="true" aria-label={`Finished ${book.title}`}>
        <div className={`finished-hero${step === "compare" ? " tucked" : ""}`}>
          <div ref={hero} className="finished-cover">
            <Cover url={book.cover_url} size="lg" />
          </div>
        </div>

        {step === "intro" && (
          <div className={`finished-body${ready ? " in" : ""}`}>
            <div className="finished-kicker">Finished</div>
            <h2 className="finished-title">{book.title}</h2>
            {book.author && <p className="muted">{book.author}</p>}
            <div className="finished-actions">
              <button type="button" className="btn-secondary" onClick={() => close()}>
                Later
              </button>
              <button ref={start} type="button" className="btn-primary" disabled={!ranked} onClick={startRanking}>
                Rank it
              </button>
            </div>
          </div>
        )}

        {step === "compare" && other && (
          <div className="finished-body in">
            <div className="finished-kicker">
              Match-up {Math.min(asked + 1, rounds)} of about {rounds}
            </div>
            <h2 className="finished-title">Which did you like more?</h2>
            <div className="versus">
              <button
                type="button"
                className={`versus-choice${picked === "new" ? " won" : picked === "old" ? " lost" : ""}`}
                onClick={() => pick("new")}
              >
                <Cover url={book.cover_url} />
                <span className="title">{book.title}</span>
                <span className="author">Just finished</span>
              </button>
              <span className="versus-or">or</span>
              <button
                key={other.book_id}
                type="button"
                className={`versus-choice incoming${picked === "old" ? " won" : picked === "new" ? " lost" : ""}`}
                onClick={() => pick("old")}
              >
                <Cover url={other.cover_url} />
                <span className="title">{other.title}</span>
                <span className="author">Your #{mid + 1}</span>
              </button>
            </div>
            <button type="button" className="link finished-tie" onClick={() => pick("tie")}>
              Too close to call
            </button>
          </div>
        )}

        {rank !== null && ranked && (step === "ranked" || step === "leaving") && (
          <div className="finished-body in">
            <Countdown from={ranked.length + 1} to={rank + 1} />
            <p className="muted finished-between">
              {rank === 0
                ? "Your new favorite."
                : rank === ranked.length
                  ? `Right after ${ranked[rank - 1].title}.`
                  : `Between ${ranked[rank - 1].title} and ${ranked[rank].title}.`}
            </p>
            <textarea
              className="review finished-review"
              aria-label="Review"
              placeholder="What stuck with you? (optional)"
              value={text}
              onChange={(e) => setReview(e.target.value)}
            />
            {error && <div className="error-text">{error}</div>}
            <div className="finished-actions">
              <button type="button" className="btn-secondary" onClick={() => close({ rank, review: saved })}>
                Skip review
              </button>
              <button type="button" className="btn-primary" onClick={() => close({ rank, review: text.trim() })}>
                {text.trim() && text !== saved ? "Save" : "Done"}
              </button>
            </div>
          </div>
        )}
        {error && step !== "ranked" && <div className="error-text">{error}</div>}
      </div>
    </div>
  );
}

// Ticks down from the bottom of the list to where the book landed.
function Countdown({ from, to }: { from: number; to: number }) {
  const [n, setN] = useState(from);
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (n <= to) {
      bump(el.current, "settled");
      return;
    }
    const t = setTimeout(
      () => {
        setN((x) => x - 1);
        bump(el.current, "ticked");
      },
      90 + 220 / (n - to + 1),
    );
    return () => clearTimeout(t);
  }, [n, to]);
  return (
    <div className="finished-rank" ref={el}>
      <span className="finished-hash">#</span>
      {n}
    </div>
  );
}
