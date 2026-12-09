import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  api,
  type ClubDetailData,
  type ClubMember,
  type ClubNomination,
  type ClubStage,
  errorMessage,
  type User,
} from "../api";
import { usePending } from "../usePending";
import { ClubResults } from "./ClubResults";
import { ClubShelf } from "./ClubShelf";
import { Byline, Cover } from "./ui/Book";
import { IconChevronLeft, IconClock } from "./ui/icons";
import { ConfirmDialog, Modal } from "./ui/Modal";
import { RemoveButton } from "./ui/RemoveButton";
import { StatusPicker } from "./ui/StatusPicker";

const SUGGESTED_INVITES = 6;

function goBackToClubs() {
  // Arrived from inside the app (the clubs list)? Go back so the browser
  // history stays sensible. Deep-linked directly? Just open the list.
  if (document.referrer.startsWith(window.location.origin) && window.history.length > 1) {
    window.history.back();
  } else {
    window.location.hash = "#/clubs";
  }
}

function BackToClubs() {
  return (
    <div className="club-back">
      <button type="button" className="link" onClick={goBackToClubs} title="Back to clubs">
        <IconChevronLeft />
        Clubs
      </button>
    </div>
  );
}

// Counts from when the server's figure arrived, so the viewer's clock doesn't matter.
function Countdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const end = Date.now() + seconds * 1000;
    setLeft(seconds);
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250);
    return () => clearInterval(timer);
  }, [seconds]);
  return <>{left > 0 ? `in ${left}s` : "now"}</>;
}

export default function ClubDetail({ user, clubId }: { user: User; clubId: number }) {
  const [data, setData] = useState<ClubDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [showLeave, setShowLeave] = useState(false);
  const [transferTarget, setTransferTarget] = useState<number | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [showMemberLeave, setShowMemberLeave] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [vetoTarget, setVetoTarget] = useState<ClubNomination | null>(null);
  const [vetoBusy, setVetoBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ClubNomination | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [runoffTitles, setRunoffTitles] = useState<string[] | null>(null);
  // An edited ballot that hasn't been saved yet.
  const [draft, setDraft] = useState<number[] | null>(null);
  const ballotSaves = useRef(0);
  const [runoffBusy, setRunoffBusy] = useState(false);
  const [showResetVote, setShowResetVote] = useState(false);
  const { busy, run } = usePending();
  // Watching the vote close reveals the pick; arriving after it closed doesn't replay that.
  const [revealed, setRevealed] = useState(false);
  const lastStage = useRef<ClubStage | null>(null);
  const stage = data?.stage ?? null;
  useEffect(() => {
    if (stage === "closed" && (lastStage.current === "voting" || lastStage.current === "runoff")) setRevealed(true);
    lastStage.current = stage;
  }, [stage]);

  const load = useCallback(
    async (background = false) => {
      try {
        const d = await api<{ club: ClubDetailData }>(`/api/clubs/${clubId}`);
        setData(d.club);
        setError("");
      } catch (e) {
        // A background poll shouldn't tear down the page on a transient
        // blip — but losing your membership or the club itself is a real
        // state change worth surfacing immediately.
        const gone = /not a member|haven't joined|Club not found/i.test(errorMessage(e));
        if (!background || gone) {
          setError(errorMessage(e));
          setData(null);
        }
      } finally {
        setLoading(false);
      }
    },
    [clubId],
  );

  useEffect(() => {
    load();
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => {
        if (document.visibilityState === "visible") load(true);
      }, 5000);
    };

    // Live updates: the server pushes club changes over Server-Sent Events
    // the moment they happen. If the stream can't connect (blocked proxy,
    // unsupported runtime), fall back to 5s polling — which also briefly
    // covers the reconnect gap after the server rotates the stream.
    const es = new EventSource(`/api/clubs/${clubId}/events`);
    es.onopen = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
    };
    es.onerror = () => startPolling();
    es.onmessage = (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.club) {
          setData(d.club);
          setError("");
        }
      } catch {
        // ignore malformed events
      }
    };
    es.addEventListener("gone", (ev) => {
      const e = ev as MessageEvent;
      es.close();
      let msg = "You no longer have access to this club";
      try {
        msg = JSON.parse(e.data).error || msg;
      } catch {
        // keep default
      }
      setData(null);
      setError(msg);
    });

    return () => {
      es.close();
      if (poll) clearInterval(poll);
    };
  }, [clubId, load]);

  if (loading) {
    return (
      <div className="page">
        <BackToClubs />
        <div className="loading">Loading…</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page">
        <BackToClubs />
        {error && <div className="error">{error}</div>}
      </div>
    );
  }

  const isOwner = data.myRole === "owner";
  const nominating = data.stage === "nominating";
  const runoff = data.stage === "runoff";
  const voting = data.stage === "voting" || runoff;
  const transferCandidates = data.members.filter((m) => m.status === "accepted" && m.role !== "owner");
  const activeNominations = data.nominations.filter((n) => n.vetoed_by == null);
  const inPlay = activeNominations.filter((n) => !n.eliminated);
  const ballot = draft ?? data.myBallot;

  async function act(fn: () => Promise<unknown>, message?: string) {
    setError("");
    setInfo("");
    try {
      await fn();
      if (message) setInfo(message);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  // The draft stays up until the last save lands, so live updates can't undo newer edits.
  async function saveBallot(next: number[]) {
    setDraft(next);
    setError("");
    const save = ++ballotSaves.current;
    try {
      const d = await api<{ club: ClubDetailData }>(`/api/clubs/${clubId}/vote`, {
        method: "POST",
        body: JSON.stringify({ ballot: next }),
      });
      if (save === ballotSaves.current) setData(d.club);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      if (save === ballotSaves.current) setDraft(null);
    }
  }

  async function veto() {
    if (!vetoTarget) return;
    setVetoBusy(true);
    try {
      await api(`/api/clubs/${clubId}/veto`, {
        method: "POST",
        body: JSON.stringify({ nominationId: vetoTarget.id }),
      });
      setVetoTarget(null);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setVetoBusy(false);
    }
  }

  async function removeNomination() {
    if (!removeTarget) return;
    setRemoveBusy(true);
    try {
      await api(`/api/clubs/${clubId}/nominations/${removeTarget.id}`, { method: "DELETE" });
      setRemoveTarget(null);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRemoveBusy(false);
    }
  }

  async function closeVote() {
    setError("");
    setInfo("");
    try {
      await api(`/api/clubs/${clubId}/close-vote`, { method: "POST" });
      setInfo("Vote closed — winner picked.");
      await load();
    } catch (e) {
      // Only a tie can't be closed outright — offer the runoff that settles it.
      if (e instanceof ApiError && Array.isArray(e.data.runoffTitles)) setRunoffTitles(e.data.runoffTitles);
      else setError(errorMessage(e));
    }
  }

  async function startRunoff() {
    setRunoffBusy(true);
    try {
      await api(`/api/clubs/${clubId}/runoff`, { method: "POST" });
      setRunoffTitles(null);
      setInfo("Runoff started — everyone votes again between the tied books.");
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRunoffBusy(false);
    }
  }

  async function openNominations() {
    await act(
      () => api(`/api/clubs/${clubId}/open-nominations`, { method: "POST" }),
      "Nominations are open for the next pick.",
    );
  }

  async function startVoting() {
    await act(
      () => api(`/api/clubs/${clubId}/start-voting`, { method: "POST" }),
      "Voting is open — nominations are locked.",
    );
  }

  async function backToNominations() {
    setShowResetVote(false);
    await act(
      () => api(`/api/clubs/${clubId}/back-to-nominations`, { method: "POST" }),
      "Voting reset — back to nominations.",
    );
  }

  async function removeMember(userId: number) {
    await act(() => api(`/api/clubs/${clubId}/members/${userId}`, { method: "DELETE" }));
  }

  async function leave() {
    setLeaveBusy(true);
    try {
      await api(`/api/clubs/${clubId}/leave`, { method: "POST" });
      window.location.hash = "#/clubs";
    } catch (e) {
      setError(errorMessage(e));
      setLeaveBusy(false);
      setShowMemberLeave(false);
    }
  }

  function requestLeave() {
    // The owner can't just leave — they have to hand the club over
    // (transfer & leave) or delete it.
    if (isOwner) {
      setTransferTarget(null);
      setShowLeave(true);
      return;
    }
    setShowMemberLeave(true);
  }

  async function transferAndLeave() {
    if (transferTarget == null) return;
    setTransferBusy(true);
    try {
      await api(`/api/clubs/${clubId}/transfer`, {
        method: "POST",
        body: JSON.stringify({ userId: transferTarget }),
      });
      window.location.hash = "#/clubs";
    } catch (e) {
      setError(errorMessage(e));
      setTransferBusy(false);
    }
  }

  function requestDelete() {
    setShowDelete(true);
  }

  async function deleteClub() {
    setDeleteBusy(true);
    try {
      await api(`/api/clubs/${clubId}`, { method: "DELETE" });
      window.location.hash = "#/clubs";
    } catch (e) {
      setError(errorMessage(e));
      setDeleteBusy(false);
      setShowDelete(false);
    }
  }

  return (
    <div className="page">
      <BackToClubs />
      <div className="page-head">
        <h2>{data.club.name}</h2>
        {data.club.description && <p className="muted">{data.club.description}</p>}
      </div>

      {error && <div className="error">{error}</div>}
      {info && <div className="success">{info}</div>}

      {data.currentPick && (
        <CurrentPick pick={data.currentPick} hero={!nominating && !voting} revealed={revealed} onMoved={load} />
      )}

      <section>
        <div className="card-head">
          <h3 className="section-title">
            {nominating ? "Nominate the next book" : voting ? "Vote for the next book" : "Next book"}
          </h3>
          {isOwner && nominating && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => run("stage", startVoting)}
              disabled={activeNominations.length === 0 || !!busy("stage")}
              title={
                activeNominations.length === 0
                  ? "Nominate at least one book first"
                  : "Lock nominations and open the vote"
              }
            >
              {busy("stage") ? "Starting…" : "Start voting"}
            </button>
          )}
          {isOwner && voting && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => run("stage", closeVote)}
              disabled={inPlay.length === 0 || data.votedCount === 0 || !!busy("stage")}
              title={
                activeNominations.length === 0
                  ? data.nominations.length > 0
                    ? "Every nomination was vetoed"
                    : "Nominate at least one book first"
                  : data.votedCount === 0
                    ? "Waiting for votes"
                    : "Most points wins"
              }
            >
              {busy("stage") ? "Closing…" : runoff ? "Close runoff" : "Close voting"}
            </button>
          )}
          {isOwner && !voting && !nominating && (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => run("stage", openNominations)}
              disabled={!!busy("stage")}
            >
              {busy("stage") ? "Opening…" : "Start nominations"}
            </button>
          )}
        </div>
        {!voting && !nominating && !isOwner && (
          <p className="muted">The owner hasn't opened nominations for the next book yet.</p>
        )}

        {runoff && (
          <div className="club-banner">
            <IconClock size={18} />
            <span>
              <strong>Runoff</strong> — {inPlay.map((n) => `"${n.title}"`).join(" vs ")}. Vote again between these to
              break the tie.
            </span>
          </div>
        )}

        {data.advanceIn != null && (nominating || voting) && (
          <div className="club-banner">
            <IconClock size={18} />
            <span>
              {nominating ? (
                <>
                  <strong>Everyone has nominated</strong> — voting opens <Countdown seconds={data.advanceIn} />.
                  Withdraw a nomination to hold it.
                </>
              ) : (
                <>
                  <strong>Everyone has voted</strong> — the {runoff ? "runoff" : "vote"} closes{" "}
                  <Countdown seconds={data.advanceIn} />. Take a book off your ballot to hold it.
                </>
              )}
            </span>
          </div>
        )}

        {(nominating || voting) && (
          <ClubShelf
            data={data}
            userId={user.id}
            isOwner={isOwner}
            ballot={ballot}
            onBallot={saveBallot}
            onNominated={load}
            onVeto={setVetoTarget}
            onRemove={setRemoveTarget}
          />
        )}

        {voting && isOwner && (
          <p className="muted club-note">
            <button type="button" className="link" onClick={() => setShowResetVote(true)}>
              Back to nominations
            </button>
          </p>
        )}
      </section>

      {data.currentPick && (
        <ClubResults clubId={clubId} current={data.currentPick} past={data.pastPicks} onMoved={load} />
      )}

      <section>
        <h3 className="section-title">Members</h3>
        <MembersPane
          data={data}
          userId={user.id}
          isOwner={isOwner}
          onRemove={removeMember}
          onInvited={load}
          onError={setError}
        />
        <div className="club-footer-actions">
          <button type="button" className="link danger" onClick={requestLeave}>
            Leave club
          </button>
          {isOwner && (
            <button type="button" className="link danger" onClick={requestDelete}>
              Delete club
            </button>
          )}
        </div>
      </section>

      {data.pastPicks.length > 0 && (
        <section>
          <h3 className="section-title">Past picks</h3>
          <ul className="book-list">
            {data.pastPicks.map((p) => (
              <li key={p.id} className="book-row">
                <Cover url={p.cover_url} size="sm" />
                <div className="info">
                  <div className="title">
                    <a href={`#/book/${p.book_id}`} className="book-title-link">
                      {p.title}
                    </a>
                  </div>
                  <Byline author={p.author} year={p.first_publish_year} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showMemberLeave && (
        <ConfirmDialog
          title="Leave this club"
          confirmLabel="Leave club"
          busyLabel="Leaving…"
          busy={leaveBusy}
          danger
          onConfirm={leave}
          onCancel={() => setShowMemberLeave(false)}
        >
          Leave "{data.club.name}"? You'll need a new invite to rejoin.
        </ConfirmDialog>
      )}

      {showLeave && (
        <Modal title="Leave this club" onClose={() => setShowLeave(false)}>
          <div className="modal-body">
            <p className="muted">
              You own this club. Transfer ownership to one of its members to leave — or delete the club for everyone.
            </p>
            {transferCandidates.length > 0 ? (
              <>
                <div className="field">
                  <span className="field-label">Transfer ownership to</span>
                  <div className="chip-picker">
                    {transferCandidates.map((m) => (
                      <button
                        type="button"
                        key={m.user_id}
                        className={`chip${transferTarget === m.user_id ? " picked" : ""}`}
                        onClick={() => setTransferTarget(m.user_id)}
                      >
                        {m.username}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="form-actions">
                  <button type="button" className="btn-secondary" onClick={() => setShowLeave(false)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={transferTarget == null || transferBusy}
                    onClick={transferAndLeave}
                  >
                    {transferBusy ? "Transferring…" : "Transfer ownership & leave"}
                  </button>
                </div>
              </>
            ) : (
              <div className="empty">You're the only member. Invite someone first — or delete the club below.</div>
            )}
            <div className="modal-footer">
              <button
                type="button"
                className="link danger"
                onClick={() => {
                  setShowLeave(false);
                  requestDelete();
                }}
              >
                Delete this club instead
              </button>
            </div>
          </div>
        </Modal>
      )}

      {runoffTitles && (
        <ConfirmDialog
          title="It's a tie"
          confirmLabel="Start runoff"
          busyLabel="Starting…"
          busy={runoffBusy}
          onConfirm={startRunoff}
          onCancel={() => setRunoffTitles(null)}
        >
          {runoffTitles.map((t) => `"${t}"`).join(" and ")} are tied. Start a runoff? Everyone votes again between just
          these books.
        </ConfirmDialog>
      )}

      {showResetVote && (
        <ConfirmDialog
          title="Reset voting?"
          confirmLabel="Reset voting"
          onConfirm={backToNominations}
          onCancel={() => setShowResetVote(false)}
        >
          All cast votes are cleared{runoff ? " and the runoff ends" : ""}, and the club goes back to the nomination
          stage. Nominations stay so the field can be adjusted before voting again.
        </ConfirmDialog>
      )}

      {vetoTarget && (
        <ConfirmDialog
          title="Veto this book"
          confirmLabel="Veto book"
          busyLabel="Vetoing…"
          busy={vetoBusy}
          danger
          onConfirm={veto}
          onCancel={() => setVetoTarget(null)}
        >
          Veto "{vetoTarget.title}"? It's struck from this vote and ballots ranking it move their later choices up. You
          only get one veto per vote, and this can't be undone.
        </ConfirmDialog>
      )}

      {removeTarget && (
        <ConfirmDialog
          title="Remove this book"
          confirmLabel="Remove book"
          busyLabel="Removing…"
          busy={removeBusy}
          danger
          onConfirm={removeNomination}
          onCancel={() => setRemoveTarget(null)}
        >
          Remove "{removeTarget.title}" from the vote? It leaves the list entirely, along with any votes for it, and can
          be nominated again like new.
        </ConfirmDialog>
      )}

      {showDelete && (
        <ConfirmDialog
          title="Delete this club"
          confirmLabel="Delete club"
          busyLabel="Deleting…"
          busy={deleteBusy}
          danger
          onConfirm={deleteClub}
          onCancel={() => setShowDelete(false)}
        >
          Delete "{data.club.name}"? Nominations, votes, and picks are removed for every member. This can't be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}

// Between rounds the pick takes the stage; while the next is chosen it shrinks to a row.
function CurrentPick({
  pick,
  hero,
  revealed,
  onMoved,
}: {
  pick: NonNullable<ClubDetailData["currentPick"]>;
  hero: boolean;
  revealed: boolean;
  onMoved: () => Promise<void>;
}) {
  if (hero) {
    return (
      <section className={`club-pick${revealed ? " revealed" : ""}`}>
        <span className="shelf-kicker">{revealed ? "The club picked" : "Current read"}</span>
        <div className="club-pick-cover">
          <Cover url={pick.cover_url} size="lg" />
        </div>
        <h3 className="club-pick-title">
          <a href={`#/book/${pick.book_id}`} className="book-title-link">
            {pick.title}
          </a>
        </h3>
        <Byline author={pick.author} year={pick.first_publish_year} />
        <StatusPicker status={pick.mine} book={{ book_id: pick.book_id }} onChange={() => onMoved()} />
      </section>
    );
  }
  return (
    <section>
      <h3 className="section-title">Current read</h3>
      <ul className="book-list">
        <li className="book-row">
          <Cover url={pick.cover_url} />
          <div className="info">
            <div className="title">
              <a href={`#/book/${pick.book_id}`} className="book-title-link">
                {pick.title}
              </a>
            </div>
            <Byline author={pick.author} year={pick.first_publish_year} />
          </div>
          <div className="actions">
            <StatusPicker status={pick.mine} book={{ book_id: pick.book_id }} onChange={() => onMoved()} />
          </div>
        </li>
      </ul>
    </section>
  );
}

function MembersPane({
  data,
  userId,
  isOwner,
  onRemove,
  onInvited,
  onError,
}: {
  data: ClubDetailData;
  userId: number;
  isOwner: boolean;
  onRemove: (userId: number) => Promise<void>;
  onInvited: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const { busy, run } = usePending();
  const [friends, setFriends] = useState<{ user_id: number; username: string }[]>([]);
  const [addQ, setAddQ] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [note, setNote] = useState("");

  function loadFriends() {
    fetchFriends().then(setFriends);
  }

  useEffect(() => {
    fetchFriends().then(setFriends);
  }, []);

  const memberIds = new Set(data.members.map((m) => m.user_id));
  const accepted = data.members.filter((m) => m.status === "accepted");
  const pending = data.members.filter((m) => m.status === "pending");
  const inviteCandidates = friends.filter(
    (f) => !memberIds.has(f.user_id) && f.username.toLowerCase().includes(addQ.trim().toLowerCase()),
  );

  async function invite(username: string) {
    onError("");
    try {
      await api(`/api/clubs/${data.club.id}/invite`, {
        method: "POST",
        body: JSON.stringify({ username }),
      });
      setAddQ("");
      await onInvited();
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  // Add someone who isn't a friend yet: send a friend request (a mutual
  // request auto-accepts, and we invite them right away). Existing friends
  // are invited directly.
  async function addByUsername(e: React.FormEvent) {
    e.preventDefault();
    const q = addQ.trim();
    if (!q || addBusy) return;
    setAddBusy(true);
    setNote("");
    onError("");
    try {
      const existing = friends.find((f) => f.username.toLowerCase() === q.toLowerCase());
      if (existing) {
        await invite(existing.username);
        setAddQ("");
        return;
      }
      const r = await api<{ username?: string; autoAccepted?: boolean }>("/api/friends/requests", {
        method: "POST",
        body: JSON.stringify({ usernameOrEmail: q }),
      });
      setAddQ("");
      if (r.autoAccepted && r.username) {
        await api(`/api/clubs/${data.club.id}/invite`, {
          method: "POST",
          body: JSON.stringify({ username: r.username }),
        });
        setNote(`You're now friends with ${r.username} — invite sent.`);
        loadFriends();
        onInvited();
      } else {
        setNote(`Friend request sent to ${r.username ?? q} — you can invite them once they accept.`);
      }
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setAddBusy(false);
    }
  }

  function memberRow(m: ClubMember) {
    return (
      <li key={m.user_id} className="row">
        <a href={`#/u/${encodeURIComponent(m.username)}`} className="club-member-name">
          {m.username}
        </a>
        <span className="muted club-member-tags">
          {[m.role === "owner" && "owner", m.status === "pending" && "invited", m.user_id === userId && "you"]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {isOwner && m.role !== "owner" && (
          <RemoveButton
            title={m.status === "pending" ? "Cancel invite" : "Remove from club"}
            onClick={() => run(`remove:${m.user_id}`, () => onRemove(m.user_id))}
            disabled={!!busy(`remove:${m.user_id}`)}
          />
        )}
      </li>
    );
  }

  return (
    <div>
      <ul className="plain-list">{[...accepted, ...pending].map(memberRow)}</ul>
      <div className="club-invite-box">
        <form className="search-bar" onSubmit={addByUsername}>
          <input
            value={addQ}
            onChange={(e) => setAddQ(e.target.value)}
            placeholder="Invite by username or email…"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="send"
          />
          {addQ.trim() && (
            <button type="submit" className="btn-secondary" disabled={addBusy}>
              {addBusy ? "Inviting…" : "Invite"}
            </button>
          )}
        </form>
        {inviteCandidates.length > 0 && (
          <div className="chip-picker">
            {inviteCandidates.slice(0, SUGGESTED_INVITES).map((f) => (
              <button
                key={f.user_id}
                type="button"
                className="chip"
                disabled={!!busy(`invite:${f.username}`)}
                onClick={() => run(`invite:${f.username}`, () => invite(f.username))}
              >
                {busy(`invite:${f.username}`) ? `Inviting ${f.username}…` : `+ ${f.username}`}
              </button>
            ))}
            {inviteCandidates.length > SUGGESTED_INVITES && (
              <span className="muted">
                and {inviteCandidates.length - SUGGESTED_INVITES} more — type a name to find them
              </span>
            )}
          </div>
        )}
        {note && <div className="muted">{note}</div>}
      </div>
    </div>
  );
}

function fetchFriends() {
  return api<{ friends: { user_id: number; username: string }[] }>("/api/friends")
    .then((d) => d.friends)
    .catch(() => []);
}
