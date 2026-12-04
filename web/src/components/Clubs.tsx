import { useEffect, useState } from "react";
import { api, type ClubInvite, type ClubStage, type ClubSummary, errorMessage } from "../api";
import { useData } from "../useData";
import { usePending } from "../usePending";

const STAGE_LABEL: Record<ClubStage, string> = {
  nominating: "Nominating",
  voting: "Voting open",
  runoff: "Runoff vote",
  closed: "",
};

interface ClubLists {
  clubs: ClubSummary[];
  invites: ClubInvite[];
}

export default function Clubs({ refreshKey, onClubsChanged }: { refreshKey: number; onClubsChanged: () => void }) {
  const { data, error: loadError, update, reload } = useData<ClubLists>("/api/clubs");
  const clubs = data?.clubs ?? [];
  const invites = data?.invites ?? [];
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const { busy, run } = usePending();

  // Invites answered from the notifications panel.
  useEffect(() => {
    if (refreshKey > 0) reload();
  }, [reload, refreshKey]);

  async function respond(clubId: number, accept: boolean) {
    setError("");
    try {
      const d = await api<ClubLists>(`/api/clubs/${clubId}/respond`, {
        method: "POST",
        body: JSON.stringify({ accept }),
      });
      update(() => d);
      // The backend marked the invite notification as read — refresh the
      // bell count (and any other panels) right away instead of waiting
      // for the 30s poll.
      onClubsChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  function openClub(clubId: number) {
    window.location.hash = `#/club/${clubId}`;
  }

  return (
    <div className="page">
      <div className="card-head">
        <h3 className="section-title">Clubs</h3>
        {!showCreate && (
          <button type="button" className="btn-primary btn-sm" onClick={() => setShowCreate(true)}>
            Start a club
          </button>
        )}
      </div>

      {(error || loadError) && <div className="error">{error || loadError}</div>}

      {invites.length > 0 && (
        <section>
          <h3 className="section-title">Club invites</h3>
          <ul className="plain-list">
            {invites.map((inv) => {
              const doing = busy(`invite:${inv.clubId}`);
              const answer = (accept: boolean) =>
                run(`invite:${inv.clubId}`, () => respond(inv.clubId, accept), accept ? "accept" : "decline");
              return (
                <li key={inv.clubId} className="row club-invite-row">
                  <div className="info">
                    <div className="title">{inv.name}</div>
                    <div className="author">Invited by {inv.inviter ? `${inv.inviter}` : "a friend"}</div>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={!!doing}
                      onClick={() => answer(false)}
                    >
                      {doing === "decline" ? "Declining…" : "Decline"}
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={!!doing}
                      onClick={() => answer(true)}
                    >
                      {doing === "accept" ? "Joining…" : "Accept"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!data ? (
        !loadError && <div className="loading">Loading…</div>
      ) : clubs.length === 0 && invites.length === 0 ? (
        <div className="empty">
          <p>No clubs yet.</p>
          <p className="muted">Start one with a few friends.</p>
        </div>
      ) : (
        <ul className="plain-list">
          {clubs.map((c) => (
            <li key={c.id}>
              <a className="row club-card" href={`#/club/${c.id}`}>
                <div className="info">
                  <div className="title">
                    {c.name}
                    {c.role === "owner" && <span className="badge">Owner</span>}
                  </div>
                  {c.description && <div className="author">{c.description}</div>}
                  <div className="author">
                    {c.memberCount} member{c.memberCount === 1 ? "" : "s"}
                    {c.invitedCount > 0 && ` · ${c.invitedCount} invited`}
                    {STAGE_LABEL[c.stage] &&
                      ` · ${STAGE_LABEL[c.stage]} · ${c.nominationCount > 0 ? `${c.nominationCount} nominated` : "no nominations yet"}`}
                  </div>
                  {c.currentPick && <div className="club-current-pick">Reading {c.currentPick.title}</div>}
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}

      {showCreate && (
        <CreateClub
          onDone={(clubId) => {
            setShowCreate(false);
            if (clubId) openClub(clubId);
            else reload();
          }}
        />
      )}
    </div>
  );
}

function CreateClub({ onDone }: { onDone: (clubId: number | null) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [friends, setFriends] = useState<{ user_id: number; username: string }[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ friends: { user_id: number; username: string }[] }>("/api/friends")
      .then((d) => setFriends(d.friends))
      .catch(() => setFriends([]));
  }, []);

  function toggle(id: number) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const d = await api<{ club: { id: number }; invited: string[]; skipped: string[] }>("/api/clubs", {
        method: "POST",
        body: JSON.stringify({
          name,
          description,
          usernames: friends.filter((f) => picked.has(f.user_id)).map((f) => f.username),
        }),
      });
      onDone(d.club.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <section className="form-section">
      <h3 className="section-title">Start a club</h3>
      {error && <div className="error">{error}</div>}
      <form className="card form" onSubmit={submit}>
        <label className="field">
          Club name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Thursday Night Reads"
            maxLength={80}
            required
            autoFocus
          />
        </label>
        <label className="field">
          Description (optional)
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What the club is about…"
            rows={2}
            maxLength={500}
          />
        </label>
        {friends.length > 0 ? (
          <div className="field">
            <span className="field-label">Invite friends</span>
            <div className="chip-picker">
              {friends.map((f) => (
                <button
                  type="button"
                  key={f.user_id}
                  className={`chip${picked.has(f.user_id) ? " picked" : ""}`}
                  onClick={() => toggle(f.user_id)}
                >
                  {f.username}
                </button>
              ))}
            </div>
            <span className="muted">
              {picked.size} of {friends.length} selected
            </span>
          </div>
        ) : (
          <div className="muted">Add some friends first — clubs are invite-only among friends.</div>
        )}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create club"}
          </button>
        </div>
      </form>
    </section>
  );
}
