import { useState } from "react";
import { api, type ClubDetailData, type ClubNomination, errorMessage, type WishlistItem } from "../api";
import { useBookSearch } from "../useBookSearch";
import { useData } from "../useData";
import { Byline, Cover } from "./ui/Book";
import { IconX } from "./ui/icons";
import { Modal } from "./ui/Modal";
import { MoreButton } from "./ui/MoreButton";
import { statusLabel } from "./ui/StatusPicker";

const MAX_NOMINATIONS = 3;
const MAX_RANKED = 3;
const PLACES = ["1st", "2nd", "3rd"];
const ROSTER_MAX = 8;
const pts = (n: number) => `${n} ${n === 1 ? "pt" : "pts"}`;

// The nominations as covers: nominate by adding one, vote by tapping them in order.
export function ClubShelf({
  data,
  userId,
  isOwner,
  ballot,
  onBallot,
  onNominated,
  onVeto,
  onRemove,
}: {
  data: ClubDetailData;
  userId: number;
  isOwner: boolean;
  ballot: number[];
  onBallot: (next: number[]) => void;
  onNominated: () => void;
  onVeto: (n: ClubNomination) => void;
  onRemove: (n: ClubNomination) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<number | null>(null);
  // Nominations already here on arrival don't pop in; ones added since do.
  const [shown] = useState(() => new Set(data.nominations.map((n) => n.id)));
  const voting = data.stage === "voting" || data.stage === "runoff";
  const members = data.members.filter((m) => m.status === "accepted");
  const left = MAX_NOMINATIONS - data.nominations.filter((n) => n.user_id === userId).length;
  const ballotFull = ballot.length >= MAX_RANKED;
  const nominators = new Set(data.nominations.map((n) => n.user_id)).size;
  // Nomination order, which holds still while you rank; books out of the running sink.
  const out = (n: ClubNomination) => n.vetoed_by != null || !!n.eliminated;
  const sorted = [
    ...data.nominations.filter((n) => !out(n)),
    ...data.nominations.filter((n) => n.vetoed_by == null && n.eliminated),
    ...data.nominations.filter((n) => n.vetoed_by != null),
  ];

  function toggle(id: number) {
    if (ballot.includes(id)) onBallot(ballot.filter((x) => x !== id));
    else if (!ballotFull) onBallot([...ballot, id]);
  }

  const hint = voting
    ? ballotFull
      ? "Ballot saved. Tap a cover to take it back."
      : `Tap your ${PLACES[ballot.length]} choice${ballot.length === 0 ? ", favorite first" : ""}.`
    : left > 0
      ? `${left} of ${MAX_NOMINATIONS} nominations left.`
      : "You've used all your nominations. Withdraw one to swap it.";

  return (
    <>
      <p className="muted club-note">{hint}</p>

      <ul className="shelf">
        {!voting && left > 0 && (
          <li>
            <button type="button" className="shelf-add" onClick={() => setAdding(true)}>
              <span className="shelf-add-plus" aria-hidden="true">
                +
              </span>
              Nominate
            </button>
          </li>
        )}
        {sorted.map((n) => {
          const rank = ballot.indexOf(n.id);
          const vetoed = n.vetoed_by != null;
          const gone = out(n);
          const mine = n.user_id === userId;
          const canVeto = voting && !gone && !data.myVetoUsed;
          const canRemove = voting ? isOwner && !n.eliminated : isOwner || (mine && !vetoed);
          const body = (
            <>
              <span className="shelf-cover">
                <Cover url={n.cover_url} />
                {rank >= 0 && (
                  <span key={`${n.id}-${rank}`} className="shelf-medal">
                    {rank + 1}
                  </span>
                )}
              </span>
              <span className="shelf-title">{n.title}</span>
              <span className="shelf-by" title={n.nominatedBy}>
                {vetoed ? `Vetoed by ${n.vetoedBy ?? "a member"}` : n.eliminated ? "Not in the runoff" : n.nominatedBy}
              </span>
            </>
          );
          return (
            <li key={n.id} className={`${shown.has(n.id) ? "" : "shelf-pop"}${gone ? " out" : ""}`}>
              {voting ? (
                <button
                  type="button"
                  className={`shelf-tile${rank >= 0 ? " ranked" : ""}`}
                  aria-pressed={rank >= 0}
                  aria-label={rank >= 0 ? `${n.title}, ranked ${PLACES[rank]}` : `Rank ${n.title}`}
                  disabled={gone || (rank < 0 && ballotFull)}
                  onClick={() => toggle(n.id)}
                >
                  {body}
                </button>
              ) : (
                <div className="shelf-tile">{body}</div>
              )}
              {!voting && canRemove && (
                <button
                  type="button"
                  className="shelf-remove"
                  title={mine ? "Withdraw" : "Remove"}
                  aria-label={`${mine ? "Withdraw" : "Remove"} ${n.title}`}
                  onClick={() => onRemove(n)}
                >
                  <IconX size={12} />
                </button>
              )}
              {voting && (canVeto || canRemove) && (
                <div className="shelf-more">
                  <MoreButton
                    title={n.title}
                    open={menu === n.id}
                    onToggle={() => setMenu(menu === n.id ? null : n.id)}
                  />
                  {menu === n.id && (
                    <div className="shelf-menu">
                      {canVeto && (
                        <button
                          type="button"
                          className="danger btn-sm"
                          onClick={() => {
                            setMenu(null);
                            onVeto(n);
                          }}
                        >
                          Veto
                        </button>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          className="danger btn-sm"
                          onClick={() => {
                            setMenu(null);
                            onRemove(n);
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="shelf-foot">
        {!voting && <Roster members={members} done={new Set(data.nominations.map((n) => n.user_id))} />}
        <span className="muted">
          {voting
            ? `${data.votedCount} of ${members.length} voted · 1st is ${pts(3)}, 2nd ${pts(2)}, 3rd ${pts(1)}`
            : `${nominators} of ${members.length} ${nominators === 1 ? "has" : "have"} nominated`}
        </span>
      </div>

      {adding && (
        <NominateSheet
          clubId={data.club.id}
          taken={new Set(data.nominations.map((n) => n.book_id))}
          onClose={() => setAdding(false)}
          onNominated={() => {
            setAdding(false);
            onNominated();
          }}
        />
      )}
    </>
  );
}

// Everyone in the club, filled in once they've nominated.
function Roster({ members, done }: { members: ClubDetailData["members"]; done: Set<number> }) {
  // Those who've nominated come first, so the faces cut off are the ones still waiting.
  const sorted = [...members].sort((a, b) => Number(done.has(b.user_id)) - Number(done.has(a.user_id)));
  const rest = sorted.slice(ROSTER_MAX);
  return (
    <ul className="roster">
      {sorted.slice(0, ROSTER_MAX).map((m) => (
        <li
          key={m.user_id}
          className={done.has(m.user_id) ? "done" : ""}
          title={`${m.username}${done.has(m.user_id) ? "" : " (waiting)"}`}
        >
          {m.username[0].toUpperCase()}
        </li>
      ))}
      {rest.length > 0 && (
        <li className="more-members" title={rest.map((m) => m.username).join(", ")}>
          +{rest.length}
        </li>
      )}
    </ul>
  );
}

function NominateSheet({
  clubId,
  taken,
  onClose,
  onNominated,
}: {
  clubId: number;
  taken: Set<number>;
  onClose: () => void;
  onNominated: () => void;
}) {
  const [q, setQ] = useState("");
  const { hits, searching, error: searchError } = useBookSearch(q, true);
  const wishlist = useData<{ books: WishlistItem[] }>("/api/me/wishlist");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const quick = wishlist.data?.books.filter((b) => !taken.has(b.book_id)).slice(0, 8) ?? [];

  async function nominate(body: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/clubs/${clubId}/nominate`, { method: "POST", body: JSON.stringify(body) });
      onNominated();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Modal title="Nominate a book" onClose={onClose}>
      <div className="modal-body">
        <div className="search-bar">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search your lists or Open Library…"
            enterKeyHint="search"
          />
          {searching && <span className="searching-indicator">Searching…</span>}
        </div>
        {(error || searchError) && <div className="error">{error || searchError}</div>}
        {!q.trim() && quick.length > 0 && (
          <>
            <span className="shelf-kicker">From your wishlist</span>
            <ul className="shelf shelf-sm">
              {quick.map((b) => (
                <li key={b.book_id}>
                  <button
                    type="button"
                    className="shelf-tile"
                    disabled={busy}
                    onClick={() => nominate({ book_id: b.book_id })}
                  >
                    <span className="shelf-cover">
                      <Cover url={b.cover_url} />
                    </span>
                    <span className="shelf-title">{b.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {hits.length > 0 && (
          <ul className="result-list">
            {hits.map((h) => (
              <li key={h.key} className="book-row">
                <Cover url={h.coverUrl} />
                <div className="info">
                  <div className="title">
                    {h.title}
                    {h.mine && <span className="badge">{statusLabel(h.mine)}</span>}
                  </div>
                  <Byline author={h.author} year={h.year} />
                </div>
                {h.bookId != null && taken.has(h.bookId) ? (
                  <span className="muted">Already in</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => nominate(h.bookId != null ? { book_id: h.bookId } : { ol_key: h.key, year: h.year })}
                  >
                    Nominate
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
