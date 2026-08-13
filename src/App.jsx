import React, { useState, useEffect, useMemo, useRef } from "react";
import entranceImg from "./assets/entrance.jpg";
import calendarImg from "./assets/calendar.jpg";
import shelvesImg from "./assets/shelves.jpg";
import spinImg from "./assets/spin.jpg";
import discussImg from "./assets/discuss.jpg";
import { getMe, setMe as saveMeLocal, readClubRow, writeClubRow, subscribeToClub } from "./storage";
import {
  pushSupported,
  isStandalone,
  getExistingSubscription,
  enableNotifications,
  disableNotifications,
  notifyMeetingChange,
} from "./notifications";



/* ============================================================
   BOOKED AND BLESSED — a shared book club library
   Shared storage means every club member sees the same shelves,
   ratings, reviews and reading progress.
   ============================================================ */


const GENRES = ["Thriller", "Mystery", "Fantasy", "Romance"];
// Wider jewel-tone palette, shared by book spines and member profile colors
const PROFILE_COLORS = [
  "#5C1F26", "#1A472A", "#0E1A40", "#4A2035",
  "#23324D", "#6B4B14", "#3D2450", "#1F3B36",
  "#701F26", "#0D3B3E",
];
const SHELVES = ["Want to read", "Reading", "Read"];

const BLANK_CLUB = {
  books: [],
  entries: {},
  activity: [],
  currentBookId: null,
  meeting: { date: "", time: "", location: "" },
  lastSpin: null,
  poll: null,
  avatarColors: {},
  discussion: [],
  bibleStudy: { date: "2026-08-09", time: "1:00 PM", intervalWeeks: 2 },
  biblePlan: {},
};

/* ---------- helpers ---------- */

const uid = () => Math.random().toString(36).slice(2, 9);

async function searchBooksOnline(query) {
  const apiKey = import.meta.env.VITE_GOOGLE_BOOKS_API_KEY;
  const keyParam = apiKey ? `&key=${apiKey}` : "";
  const res = await fetch(
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
      query
    )}&maxResults=8${keyParam}`
  );
  if (!res.ok) throw new Error("search request failed");
  const data = await res.json();
  return (data.items || [])
    .map((it, i) => {
      const v = it.volumeInfo || {};
      return {
        id: it.id || `${v.title}__${i}`,
        title: v.title,
        author: (v.authors || []).join(", "),
        pages: v.pageCount || null,
        year: v.publishedDate ? v.publishedDate.slice(0, 4) : "",
      };
    })
    .filter((b) => b.title && b.author);
}

const hue = (str) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
};

const spineColor = (title) => {
  const h = hue(title || "book");
  return PROFILE_COLORS[h % PROFILE_COLORS.length];
};

const timeAgo = (ts) => {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

/* ---------- storage ---------- */

async function readClub() {
  try {
    const parsed = await readClubRow();
    if (!parsed) return { ...BLANK_CLUB };
    const merged = { ...BLANK_CLUB, ...parsed };
    if (typeof merged.meeting === "string") {
      merged.meeting = { date: "", time: "", location: merged.meeting };
    }
    merged.meeting = { ...BLANK_CLUB.meeting, ...(merged.meeting || {}) };
    merged.activity = (merged.activity || []).filter(
      (a) => !/^spun /.test(a.text || "")
    );
    return merged;
  } catch {
    return { ...BLANK_CLUB };
  }
}

async function writeClub(data) {
  return writeClubRow(data);
}

/* ============================================================
   APP
   ============================================================ */

export default function BookedAndBlessed() {
  const [me, setMe] = useState(null);
  const [club, setClub] = useState(BLANK_CLUB);
  const [tab, setTab] = useState("home");
  const [shelfTarget, setShelfTarget] = useState("Reading");
  const [openBook, setOpenBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);
  const [addModal, setAddModal] = useState(null);

  /* fonts */
  useEffect(() => {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href =
      "https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700&family=Cormorant+Garamond:ital,wght@0,400;0,600;0,700;1,400&display=swap";
    document.head.appendChild(l);
    return () => document.head.removeChild(l);
  }, []);

  /* initial load */
  useEffect(() => {
    (async () => {
      const name = getMe();
      setMe(name);
      setClub(await readClub());
      setLoading(false);
    })();
  }, []);

  /* live updates via Supabase realtime, plus a slow poll as a fallback */
  useEffect(() => {
    if (!me) return;
    const unsubscribe = subscribeToClub((data) => {
      if (saving) return;
      setClub((prev) => ({ ...prev, ...data }));
    });
    return unsubscribe;
  }, [me, saving]);

  /* poll for club updates so members see each other's activity */
  useEffect(() => {
    if (!me) return;
    const t = setInterval(async () => {
      if (saving) return;
      setClub(await readClub());
    }, 12000);
    return () => clearInterval(t);
  }, [me, saving]);

  const flash = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  /* read-modify-write so two members editing at once don't wipe each other */
  const mutate = async (fn, note) => {
    setSaving(true);
    const fresh = await readClub();
    const next = fn(fresh);
    setClub(next);
    const ok = await writeClub(next);
    setSaving(false);
    if (!ok) flash("Couldn't save. Check your connection and try again.");
    else if (note) flash(note);
    return ok;
  };

  const logActivity = (draft, text) => {
    draft.activity = [
      { id: uid(), who: me, text, ts: Date.now() },
      ...(draft.activity || []),
    ].slice(0, 50);
  };

  const saveName = async (name) => {
    const clean = name.trim();
    if (!clean) return;
    saveMeLocal(clean);
    setMe(clean);
    await mutate((d) => {
      if (!d.entries[clean]) d.entries[clean] = {};
      logActivityFor(d, clean, "joined the club");
      return d;
    });
  };

  const logActivityFor = (draft, who, text) => {
    draft.activity = [
      { id: uid(), who, text, ts: Date.now() },
      ...(draft.activity || []),
    ].slice(0, 50);
  };

  /* ---------- book actions ---------- */

  const addBook = async (book) => {
    const id = uid();
    const { shelf, ...bookData } = book;
    const startShelf = SHELVES.includes(shelf) ? shelf : "Want to read";
    await mutate((d) => {
      d.books = [{ ...bookData, id, addedBy: me, ts: Date.now() }, ...d.books];
      d.entries[me] = d.entries[me] || {};
      d.entries[me][id] = {
        shelf: startShelf,
        pagesRead: startShelf === "Read" && bookData.pages ? bookData.pages : 0,
      };
      logActivity(d, `added ${book.title} to the library`);
      return d;
    }, `${book.title} added`);
    setAddModal(null);
  };

  const setShelf = (bookId, shelf) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      d.entries[me] = d.entries[me] || {};
      const e = (d.entries[me][bookId] = d.entries[me][bookId] || { pagesRead: 0 });
      e.shelf = shelf;
      if (shelf === "Read" && b?.pages) e.pagesRead = b.pages;
      if (shelf === "Want to read") e.pagesRead = 0;
      logActivity(d, `moved ${b?.title} to ${shelf.toLowerCase()}`);
      return d;
    });

  const setRating = (bookId, rating) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      d.entries[me] = d.entries[me] || {};
      const e = (d.entries[me][bookId] = d.entries[me][bookId] || {
        shelf: "Read",
        pagesRead: 0,
      });
      e.rating = rating;
      logActivity(d, `rated ${b?.title} ${rating} star${rating === 1 ? "" : "s"}`);
      return d;
    });

  const setReview = (bookId, review) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      d.entries[me] = d.entries[me] || {};
      const e = (d.entries[me][bookId] = d.entries[me][bookId] || {
        shelf: "Read",
        pagesRead: 0,
      });
      e.review = review;
      return d;
    }, "Review saved");

  const setProgress = (bookId, pagesRead) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      d.entries[me] = d.entries[me] || {};
      const e = (d.entries[me][bookId] = d.entries[me][bookId] || { pagesRead: 0 });
      e.pagesRead = pagesRead;
      if (e.shelf !== "Read") e.shelf = "Reading";
      if (b?.pages && pagesRead >= b.pages) {
        e.shelf = "Read";
        logActivity(d, `finished ${b.title}`);
      }
      return d;
    });

  const pickClubBook = (bookId) =>
    mutate((d) => {
      d.currentBookId = bookId;
      const b = d.books.find((x) => x.id === bookId);
      logActivity(d, `set ${b?.title} as the club pick`);
      return d;
    }, "Club pick updated");

  const setMeeting = (meeting) => {
    const result = mutate((d) => {
      d.meeting = meeting;
      logActivity(d, "updated the next meeting");
      return d;
    }, "Meeting details saved");
    if (meeting?.date) {
      const dateLabel = new Date(`${meeting.date}T00:00:00`).toLocaleDateString(
        undefined,
        { weekday: "long", month: "long", day: "numeric" }
      );
      notifyMeetingChange({
        who: me,
        dateLabel,
        time: meeting.time,
        location: meeting.location,
      });
    }
    return result;
  };

  const setBibleStudy = (updates) =>
    mutate((d) => {
      d.bibleStudy = { ...(d.bibleStudy || {}), ...updates };
      return d;
    }, "Bible study schedule saved");

  const setBibleReading = (dateKey, text) =>
    mutate((d) => {
      d.biblePlan = { ...(d.biblePlan || {}) };
      if (text.trim()) d.biblePlan[dateKey] = text.trim();
      else delete d.biblePlan[dateKey];
      return d;
    }, "Reading plan saved");

  const saveSpin = (genre) =>
    mutate((d) => {
      d.lastSpin = { genre, who: me, ts: Date.now() };
      return d;
    });

  const startPoll = (genre, bookIds) =>
    mutate((d) => {
      d.poll = { genre, bookIds, votes: {}, ts: Date.now() };
      logActivity(d, `started a vote for the next ${genre.toLowerCase()} read`);
      return d;
    }, "Vote started — cast your pick");

  const castVote = (bookId) =>
    mutate((d) => {
      if (!d.poll) return d;
      d.poll.votes = { ...d.poll.votes, [me]: bookId };
      return d;
    });

  const finalizePoll = () =>
    mutate((d) => {
      if (!d.poll) return d;
      const counts = {};
      Object.values(d.poll.votes).forEach((v) => {
        counts[v] = (counts[v] || 0) + 1;
      });
      let winner = d.poll.bookIds[0];
      let max = -1;
      d.poll.bookIds.forEach((id) => {
        const c = counts[id] || 0;
        if (c > max) {
          max = c;
          winner = id;
        }
      });
      const b = d.books.find((x) => x.id === winner);
      d.currentBookId = winner;
      logActivity(d, `the club voted in ${b?.title} as the next read`);
      d.poll = null;
      return d;
    }, "The vote is in — club pick updated");

  const cancelPoll = () =>
    mutate((d) => {
      d.poll = null;
      return d;
    }, "Vote cancelled");

  const setAvatarColor = (color) =>
    mutate((d) => {
      d.avatarColors = { ...(d.avatarColors || {}), [me]: color };
      return d;
    }, "Avatar color updated");

  const removeMember = (name) =>
    mutate((d) => {
      delete d.entries[name];
      if (d.avatarColors) delete d.avatarColors[name];
      if (d.poll?.votes) delete d.poll.votes[name];
      logActivity(d, `${name} left the club`);
      return d;
    }, `${name} removed`);

  const leaveClub = async () => {
    await removeMember(me);
    saveMeLocal("");
    setMe(null);
  };

  const addDiscussionPoint = (text, bookId) => {
    const clean = text.trim();
    if (!clean) return;
    return mutate((d) => {
      const book = bookId ? d.books.find((b) => b.id === bookId) : null;
      d.discussion = [
        {
          id: uid(),
          bookId: bookId || null,
          text: clean,
          who: me,
          ts: Date.now(),
          replies: [],
        },
        ...(d.discussion || []),
      ];
      logActivity(
        d,
        book
          ? `started a discussion on ${book.title}`
          : "started a general discussion"
      );
      return d;
    }, "Discussion point added");
  };

  const addReply = (discussionId, text) => {
    const clean = text.trim();
    if (!clean) return;
    return mutate((d) => {
      d.discussion = (d.discussion || []).map((item) =>
        item.id === discussionId
          ? {
              ...item,
              replies: [
                ...(item.replies || []),
                { id: uid(), text: clean, who: me, ts: Date.now() },
              ],
            }
          : item
      );
      return d;
    });
  };

  const removeDiscussionPoint = (discussionId) =>
    mutate((d) => {
      d.discussion = (d.discussion || []).filter(
        (item) => item.id !== discussionId
      );
      return d;
    }, "Discussion point removed");

  const removeBook = (bookId) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      d.books = d.books.filter((x) => x.id !== bookId);
      Object.keys(d.entries).forEach((k) => delete d.entries[k][bookId]);
      if (d.currentBookId === bookId) d.currentBookId = null;
      return d;
    }, "Book removed");

  const editBookDetails = (bookId, updates) =>
    mutate((d) => {
      const b = d.books.find((x) => x.id === bookId);
      if (!b) return d;
      Object.assign(b, updates);
      return d;
    }, "Book details updated");

  /* ---------- derived ---------- */

  const myEntries = club.entries?.[me] || {};
  const currentBook = club.books.find((b) => b.id === club.currentBookId) || null;
  const members = useMemo(
    () => Object.keys(club.entries || {}).sort(),
    [club.entries]
  );

  const activeBookCount = useMemo(
    () =>
      club.books.filter((b) =>
        Object.values(club.entries || {}).some(
          (e) => e[b.id]?.shelf === "Reading" || e[b.id]?.shelf === "Read"
        )
      ).length,
    [club.books, club.entries]
  );

  const avgRating = (bookId) => {
    const vals = Object.values(club.entries || {})
      .map((e) => e[bookId]?.rating)
      .filter(Boolean);
    if (!vals.length) return null;
    return {
      avg: vals.reduce((a, b) => a + b, 0) / vals.length,
      count: vals.length,
    };
  };

  /* ---------- render ---------- */

  if (loading)
    return (
      <div className="wr-root wr-center">
        <Styles />
        <p className="wr-loading">Opening the library…</p>
      </div>
    );

  if (!me)
    return (
      <div className="wr-root">
        <Styles />
        <Welcome onSave={saveName} />
      </div>
    );

  return (
    <div className="wr-root">
      <Styles />

      <header className="wr-header">
        <div className="wr-mark">Booked &amp; Blessed</div>
        <div className="wr-sub">{members.length} member{members.length === 1 ? "" : "s"} · {activeBookCount} book{activeBookCount === 1 ? "" : "s"}</div>
      </header>

      <main className="wr-main">
        {tab === "home" && (
          <Home
            club={club}
            me={me}
            currentBook={currentBook}
            members={members}
            onOpen={setOpenBook}
            onSetMeeting={setMeeting}
            onSetBibleStudy={setBibleStudy}
            onSetBibleReading={setBibleReading}
            onGoShelves={() => {
              setShelfTarget("Reading");
              setTab("shelves");
            }}
            onGoDiscuss={() => setTab("discuss")}
            onAdd={() => setAddModal({})}
          />
        )}
        {tab === "shelves" && (
          <Shelves
            club={club}
            myEntries={myEntries}
            avgRating={avgRating}
            onOpen={setOpenBook}
            onPickSearch={(b) => setAddModal(b)}
            initialShelf={shelfTarget}
          />
        )}
        {tab === "spin" && (
          <Spin
            club={club}
            me={me}
            onSpin={saveSpin}
            onPickBook={pickClubBook}
            onOpenBook={setOpenBook}
            onGoShelves={() => {
              setShelfTarget("Want to read");
              setTab("shelves");
            }}
            onStartPoll={startPoll}
            onCastVote={castVote}
            onFinalizePoll={finalizePoll}
            onCancelPoll={cancelPoll}
          />
        )}
        {tab === "discuss" && (
          <Discuss
            club={club}
            me={me}
            onAddPoint={addDiscussionPoint}
            onAddReply={addReply}
            onRemovePoint={removeDiscussionPoint}
            onOpenBook={setOpenBook}
          />
        )}
        {tab === "club" && (
          <ClubTab
            club={club}
            members={members}
            me={me}
            currentBook={currentBook}
            onPick={pickClubBook}
            onOpen={setOpenBook}
            onSetAvatarColor={setAvatarColor}
            onRemoveMember={removeMember}
            onLeaveClub={leaveClub}
          />
        )}
      </main>

      <nav className="wr-tabs">
        {[
          ["home", "Home"],
          ["shelves", "Shelves"],
          ["spin", "Select"],
          ["discuss", "Discuss"],
          ["club", "Members"],
        ].map(([k, label]) => (
          <button
            key={k}
            className={`wr-tab ${tab === k ? "is-on" : ""}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </nav>

      {addModal && (
        <AddBook
          onAdd={addBook}
          onClose={() => setAddModal(null)}
          initial={addModal}
        />
      )}

      {openBook && (
        <BookSheet
          book={club.books.find((b) => b.id === openBook)}
          club={club}
          me={me}
          entry={myEntries[openBook] || {}}
          avg={avgRating(openBook)}
          isClubPick={club.currentBookId === openBook}
          onClose={() => setOpenBook(null)}
          onShelf={(s) => setShelf(openBook, s)}
          onRate={(r) => setRating(openBook, r)}
          onReview={(t) => setReview(openBook, t)}
          onProgress={(p) => setProgress(openBook, p)}
          onPick={() => pickClubBook(openBook)}
          onEditDetails={(updates) => editBookDetails(openBook, updates)}
          onRemove={() => {
            removeBook(openBook);
            setOpenBook(null);
          }}
        />
      )}

      {toast && <div className="wr-toast">{toast}</div>}
    </div>
  );
}

/* ============================================================
   WELCOME
   ============================================================ */

function Welcome({ onSave }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [entering, setEntering] = useState(false);

  const enter = () => {
    const clean = name.trim();
    if (!clean) {
      setErr("Enter a name so the club knows who's reading.");
      return;
    }
    setErr("");
    const reduced =
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return onSave(clean);
    setEntering(true);
    setTimeout(() => onSave(clean), 2100);
  };

  return (
    <div className={`bb-scene ${entering ? "is-entering" : ""}`}>
      <div className="bb-art">
        <img
          src={entranceImg}
          alt="Grand hall staircase at dusk"
          className="bb-photo"
        />
        <div className="bb-scrim" />
      </div>

      <div className="bb-ui">
        <header className="bb-titlewrap">
          <h1 className="bb-carved">
            Booked<span className="bb-amp">&amp;</span>Blessed
          </h1>
          <p className="bb-tagline">A library for six</p>
        </header>

        {!entering ? (
          <div className="bb-entry">
            <input
              id="name"
              className="wr-input"
              aria-label="Your first name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && enter()}
              placeholder="First name"
              maxLength={20}
            />
            {err && <p className="wr-err">{err}</p>}
            <button className="wr-btn wr-btn-gold" onClick={enter}>
              Step inside the library
            </button>
          </div>
        ) : (
          <p className="bb-entering">Welcome in, {name.trim()}</p>
        )}
      </div>
    </div>
  );
}

/* ============================================================
   HOME
   ============================================================ */

function Home({ club, me, currentBook, members, onOpen, onSetMeeting, onSetBibleStudy, onSetBibleReading, onGoShelves, onGoDiscuss, onAdd }) {
  const progressFor = (name) => {
    if (!currentBook) return 0;
    const e = club.entries?.[name]?.[currentBook.id];
    if (!e || !currentBook.pages) return 0;
    return Math.min(100, Math.round((e.pagesRead / currentBook.pages) * 100));
  };

  const [notifState, setNotifState] = useState("checking"); // checking | off | on | unsupported
  const [notifBusy, setNotifBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!pushSupported() || !isStandalone()) {
        setNotifState("unsupported");
        return;
      }
      const sub = await getExistingSubscription();
      setNotifState(sub ? "on" : "off");
    })();
  }, []);

  const toggleNotifications = async () => {
    setNotifBusy(true);
    try {
      if (notifState === "on") {
        await disableNotifications();
        setNotifState("off");
      } else {
        await enableNotifications(me);
        setNotifState("on");
      }
    } catch (err) {
      alert(err.message || "Something went wrong enabling notifications.");
    } finally {
      setNotifBusy(false);
    }
  };

  return (
    <div className="wr-page">
      <section className="wr-pick">
        <div className="wr-eyebrow">Reading together</div>
        {currentBook ? (
          <>
            <button className="wr-pick-book" onClick={() => onOpen(currentBook.id)}>
              <Spine book={currentBook} large />
              <div className="wr-pick-meta">
                <div className="wr-pick-title">{currentBook.title}</div>
                <div className="wr-pick-author">{currentBook.author}</div>
                {currentBook.genre && (
                  <div className="wr-chip">{currentBook.genre}</div>
                )}
              </div>
            </button>

            <div className="wr-progress-list">
              {members.map((name) => (
                <div className="wr-progress-row" key={name}>
                  <span className="wr-progress-name">
                    {name}{name === me ? " (you)" : ""}
                  </span>
                  <div className="wr-bar">
                    <div
                      className="wr-bar-fill"
                      style={{ width: `${progressFor(name)}%` }}
                    />
                  </div>
                  <span className="wr-progress-pct">{progressFor(name)}%</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="wr-empty">
            <p>No club pick yet. Choose one from the Club tab and everyone's progress shows up here.</p>
            <button className="wr-btn wr-btn-ghost" onClick={onGoShelves}>
              Browse the shelves
            </button>
          </div>
        )}
      </section>

      <MeetingCard meeting={club.meeting} bibleStudy={club.bibleStudy} onSave={onSetMeeting} />

      <BibleStudyCard bibleStudy={club.bibleStudy} onSave={onSetBibleStudy} />

      <ReadingPlanCard biblePlan={club.biblePlan} onSave={onSetBibleReading} />

      {notifState !== "unsupported" && (
        <button
          className="wr-btn wr-btn-ghost wr-notif-toggle"
          onClick={toggleNotifications}
          disabled={notifBusy || notifState === "checking"}
        >
          {notifState === "on"
            ? "🔔 Notifications on — tap to turn off"
            : "🔕 Enable notifications"}
        </button>
      )}
      {notifState === "unsupported" && (
        <p className="wr-muted wr-center-text wr-notif-hint">
          To get notifications, add this app to your home screen first, then
          open it from there.
        </p>
      )}

      <section className="wr-card">
        <div className="wr-eyebrow">Discussion</div>
        {club.discussion?.length ? (
          <ul className="wr-home-discuss-list">
            {club.discussion.slice(0, 3).map((item) => {
              const book = item.bookId
                ? club.books.find((b) => b.id === item.bookId)
                : null;
              const color = book ? spineColor(book.title) : "var(--gold)";
              const replies = item.replies || [];
              return (
                <li
                  key={item.id}
                  className="wr-home-discuss-item"
                  style={{ borderLeftColor: color }}
                >
                  <button
                    className="wr-home-discuss-open"
                    onClick={onGoDiscuss}
                  >
                    <div className="wr-home-discuss-top">
                      <span
                        className="wr-discuss-book-chip"
                        style={{
                          background: book ? color : "rgba(201,162,39,.18)",
                          color: book ? "var(--parchment)" : "var(--gold)",
                        }}
                      >
                        {book ? book.title : "General"}
                      </span>
                      <span className="wr-muted">{timeAgo(item.ts)}</span>
                    </div>
                    <p className="wr-home-discuss-text">{item.text}</p>
                    <span className="wr-muted">— {item.who}</span>
                  </button>

                  {replies.length > 0 && (
                    <ul className="wr-home-comments">
                      {replies.slice(-2).map((r) => (
                        <li key={r.id} className="wr-discuss-reply">
                          <span className="wr-reply-who">{r.who}</span>
                          <span className="wr-reply-text">{r.text}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {replies.length > 2 && (
                    <button
                      className="wr-home-more-comments"
                      onClick={onGoDiscuss}
                    >
                      +{replies.length - 2} more comment
                      {replies.length - 2 === 1 ? "" : "s"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="wr-empty-line">
            No discussion points yet. Start one for the next meeting.
          </p>
        )}
        <button
          className="wr-btn wr-btn-ghost wr-btn-sm"
          onClick={onGoDiscuss}
        >
          {club.discussion?.length ? "See all discussion" : "Start a discussion"}
        </button>
      </section>

      <section className="wr-card">
        <div className="wr-eyebrow">Lately</div>
        {club.activity?.length ? (
          <ul className="wr-feed">
            {club.activity.slice(0, 5).map((a) => (
              <li key={a.id} className="wr-feed-item">
                <span className="wr-feed-who">{a.who}</span> {a.text}
                <span className="wr-feed-time">{timeAgo(a.ts)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wr-empty-line">
            Nothing yet. Add a book and the club will see it here.
          </p>
        )}
      </section>

      <button className="wr-fab" onClick={onAdd} aria-label="Add a book">
        +
      </button>
    </div>
  );
}

/* ============================================================
   MEETING CARD
   ============================================================ */

function MeetingCard({ meeting, bibleStudy, onSave }) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(meeting.date || "");
  const [time, setTime] = useState(meeting.time || "");
  const [location, setLocation] = useState(meeting.location || "");

  useEffect(() => {
    setDate(meeting.date || "");
    setTime(meeting.time || "");
    setLocation(meeting.location || "");
  }, [meeting.date, meeting.time, meeting.location]);

  const parsed = useMemo(() => {
    if (!meeting.date) return null;
    const d = new Date(`${meeting.date}T00:00:00`);
    return isNaN(d.getTime()) ? null : d;
  }, [meeting.date]);

  const today = useMemo(() => {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
  }, []);

  const daysUntil = parsed
    ? Math.round((parsed.getTime() - today.getTime()) / 86400000)
    : null;

  const WINDOW = 21;
  const pct = parsed
    ? Math.max(
        0,
        Math.min(
          100,
          ((WINDOW - Math.min(Math.max(daysUntil, 0), WINDOW)) / WINDOW) * 100
        )
      )
    : 0;

  const monthDay = parsed
    ? parsed.toLocaleDateString(undefined, { month: "long", day: "numeric" })
    : null;

  const countdownText = () => {
    if (!parsed) return "No date set yet";
    if (daysUntil > 1) return `${daysUntil} days to go`;
    if (daysUntil === 1) return "Tomorrow";
    if (daysUntil === 0) return "Today";
    const past = Math.abs(daysUntil);
    return `${past} day${past === 1 ? "" : "s"} ago`;
  };

  const submit = () => {
    if (!date) return;
    onSave({ date, time: time.trim(), location: location.trim() });
    setEditing(false);
  };

  return (
    <section className="wr-card wr-meeting-card">
      <div className="wr-eyebrow">Next meeting</div>

      {editing ? (
        <div className="wr-meeting-edit">
          <label className="wr-label" htmlFor="meet-date">Date</label>
          <input
            id="meet-date"
            type="date"
            className="wr-input"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <label className="wr-label" htmlFor="meet-time">
            Time <span className="wr-muted">(optional)</span>
          </label>
          <input
            id="meet-time"
            className="wr-input"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            placeholder="6:00 PM"
          />
          <label className="wr-label" htmlFor="meet-loc">
            Location <span className="wr-muted">(optional)</span>
          </label>
          <input
            id="meet-loc"
            className="wr-input"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Mia's place"
          />
          <div className="wr-row">
            <button className="wr-btn wr-btn-gold wr-btn-sm" onClick={submit}>
              Save
            </button>
            <button
              className="wr-btn wr-btn-ghost wr-btn-sm"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {parsed ? (
            <div className="wr-meeting-headline">
              {monthDay}
              {time ? ` at ${time}` : ""}
            </div>
          ) : (
            <div className="wr-empty-line wr-meeting-headline-empty">
              Nothing scheduled. Add a date so everyone knows.
            </div>
          )}

          <MonthCalendar meetingDate={parsed} bibleStudy={bibleStudy} />

          {parsed && (
            <div className="wr-countdown">
              <div className="wr-bar">
                <div className="wr-bar-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="wr-countdown-label">{countdownText()}</div>
            </div>
          )}

          <button
            className="wr-btn wr-btn-ghost wr-btn-sm"
            onClick={() => setEditing(true)}
          >
            {parsed ? "Edit" : "Add a date"}
          </button>

          {location && (
            <div className="wr-pin">
              <PinIcon />
              <span>{location}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function BibleStudyCard({ bibleStudy, onSave }) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(bibleStudy?.date || "");
  const [time, setTime] = useState(bibleStudy?.time || "1:00 PM");

  useEffect(() => {
    setDate(bibleStudy?.date || "");
    setTime(bibleStudy?.time || "1:00 PM");
  }, [bibleStudy?.date, bibleStudy?.time]);

  const anchor = useMemo(() => {
    if (!bibleStudy?.date) return null;
    const d = new Date(`${bibleStudy.date}T00:00:00`);
    return isNaN(d.getTime()) ? null : d;
  }, [bibleStudy?.date]);

  const intervalDays = (bibleStudy?.intervalWeeks || 2) * 7;

  const nextOccurrence = useMemo(() => {
    if (!anchor) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (anchor >= today) return anchor;
    const diffDays = Math.round((today - anchor) / 86400000);
    const cyclesPassed = Math.ceil(diffDays / intervalDays);
    const next = new Date(anchor);
    next.setDate(next.getDate() + cyclesPassed * intervalDays);
    return next;
  }, [anchor, intervalDays]);

  const nextLabel = nextOccurrence
    ? nextOccurrence.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      })
    : null;

  const submit = () => {
    if (!date) return;
    onSave({ date, time: time.trim() || "1:00 PM", intervalWeeks: 2 });
    setEditing(false);
  };

  return (
    <section className="wr-card wr-bible-card">
      <div className="wr-eyebrow">Bible study · every other Sunday</div>

      {editing ? (
        <div className="wr-meeting-edit">
          <label className="wr-label" htmlFor="bible-date">
            Start date
          </label>
          <input
            id="bible-date"
            type="date"
            className="wr-input"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <label className="wr-label" htmlFor="bible-time">
            Time
          </label>
          <input
            id="bible-time"
            className="wr-input"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            placeholder="1:00 PM"
          />
          <div className="wr-row">
            <button className="wr-btn wr-btn-gold wr-btn-sm" onClick={submit}>
              Save
            </button>
            <button
              className="wr-btn wr-btn-ghost wr-btn-sm"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          {nextLabel ? (
            <div className="wr-meeting-headline">
              Next: {nextLabel} at {time}
            </div>
          ) : (
            <div className="wr-empty-line">No Bible study schedule set.</div>
          )}
          <button
            className="wr-btn wr-btn-ghost wr-btn-sm"
            onClick={() => setEditing(true)}
          >
            {nextLabel ? "Change schedule" : "Set schedule"}
          </button>
        </>
      )}
    </section>
  );
}

function ReadingPlanCard({ biblePlan, onSave }) {
  const [editingDate, setEditingDate] = useState(null);
  const [draft, setDraft] = useState("");

  const todayKey = new Date().toISOString().slice(0, 10);

  const upcoming = useMemo(() => {
    const out = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      out.push({
        key,
        label: d.toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
        }),
        reading: biblePlan?.[key] || "",
      });
    }
    return out;
  }, [biblePlan]);

  const startEdit = (key, current) => {
    setEditingDate(key);
    setDraft(current);
  };

  const submit = () => {
    onSave(editingDate, draft);
    setEditingDate(null);
    setDraft("");
  };

  return (
    <section className="wr-card">
      <div className="wr-eyebrow">Reading plan</div>
      <p className="wr-muted wr-reading-plan-hint">
        Set what to read each day — anyone who's enabled notifications gets a
        reminder that morning.
      </p>
      <ul className="wr-reading-plan-list">
        {upcoming.map((d) => (
          <li key={d.key} className="wr-reading-plan-row">
            <div className="wr-reading-plan-date">
              {d.label}
              {d.key === todayKey ? " · today" : ""}
            </div>
            {editingDate === d.key ? (
              <div className="wr-reading-plan-edit">
                <input
                  className="wr-input"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                  placeholder="e.g. Psalm 23, John 1:1-18"
                  autoFocus
                />
                <div className="wr-row">
                  <button className="wr-btn wr-btn-gold wr-btn-sm" onClick={submit}>
                    Save
                  </button>
                  <button
                    className="wr-btn wr-btn-ghost wr-btn-sm"
                    onClick={() => setEditingDate(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="wr-reading-plan-value"
                onClick={() => startEdit(d.key, d.reading)}
              >
                {d.reading || (
                  <span className="wr-muted">Tap to add a reading</span>
                )}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MonthCalendar({ meetingDate, bibleStudy }) {
  const now = useMemo(() => new Date(), []);
  const todayY = now.getFullYear();
  const todayM = now.getMonth();
  const todayD = now.getDate();

  // Show the month the meeting falls in; default to the current month.
  const viewY = meetingDate ? meetingDate.getFullYear() : todayY;
  const viewM = meetingDate ? meetingDate.getMonth() : todayM;

  const monthName = new Date(viewY, viewM, 1)
    .toLocaleDateString(undefined, { month: "long" })
    .toUpperCase();

  const daysInMonth = new Date(viewY, viewM + 1, 0).getDate();
  // Sunday-first weekday index for the 1st of the month.
  const leadIn = new Date(viewY, viewM, 1).getDay();

  const cells = [];
  for (let i = 0; i < leadIn; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const isToday = (d) => viewY === todayY && viewM === todayM && d === todayD;
  const isMeeting = (d) =>
    meetingDate &&
    viewY === meetingDate.getFullYear() &&
    viewM === meetingDate.getMonth() &&
    d === meetingDate.getDate();

  // Bible study recurs every N weeks from an anchor date. A day qualifies if
  // it's on/after the anchor and the gap in days is an exact multiple of the
  // interval (in weeks).
  const bibleAnchor = useMemo(() => {
    if (!bibleStudy?.date) return null;
    const d = new Date(`${bibleStudy.date}T00:00:00`);
    return isNaN(d.getTime()) ? null : d;
  }, [bibleStudy?.date]);
  const bibleIntervalDays = (bibleStudy?.intervalWeeks || 2) * 7;

  const isBibleStudy = (d) => {
    if (!bibleAnchor || !d) return false;
    const candidate = new Date(viewY, viewM, d);
    const diffDays = Math.round(
      (candidate.getTime() - bibleAnchor.getTime()) / 86400000
    );
    return diffDays >= 0 && diffDays % bibleIntervalDays === 0;
  };

  // Which day index (0-based within the grid, incl. lead-in blanks) today
  // and the meeting date fall on, if either is visible in this month.
  const meetingInView =
    !!meetingDate &&
    viewY === meetingDate.getFullYear() &&
    viewM === meetingDate.getMonth();
  const meetingIdx = meetingInView ? leadIn + meetingDate.getDate() - 1 : null;
  const todayInView = viewY === todayY && viewM === todayM;
  const todayIdx = todayInView ? leadIn + todayD - 1 : null;

  const rangeStart =
    meetingIdx !== null
      ? todayIdx !== null
        ? Math.min(todayIdx, meetingIdx)
        : leadIn
      : null;
  const rangeEnd =
    meetingIdx !== null
      ? todayIdx !== null
        ? Math.max(todayIdx, meetingIdx)
        : meetingIdx
      : null;

  const cellState = (i, d) => {
    if (d === null || rangeStart === null) return "";
    if (i < rangeStart || i > rangeEnd) return "";
    if (i === rangeStart && i === rangeEnd) return "in-range range-start range-end";
    if (i === rangeStart) return "in-range range-start";
    if (i === rangeEnd) return "in-range range-end";
    return "in-range";
  };

  return (
    <div
      className="wr-monthcal"
      style={{ backgroundImage: `url(${calendarImg})` }}
    >
      <div className="wr-monthcal-head">{monthName}</div>
      <div className="wr-monthcal-grid wr-monthcal-labels">
        {["S", "M", "T", "W", "T", "F", "S"].map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      <div className="wr-monthcal-grid">
        {cells.map((d, i) => (
          <span key={i} className={`wr-monthcal-cell ${cellState(i, d)}`}>
            <span
              className={`wr-monthcal-day ${
                d && isMeeting(d) ? "is-meeting" : ""
              } ${d && isToday(d) ? "is-today" : ""} ${
                d && isBibleStudy(d) ? "is-bible-study" : ""
              }`}
            >
              {d || ""}
            </span>
          </span>
        ))}
      </div>
      {bibleStudy?.date && (
        <div className="wr-monthcal-legend">
          <span className="wr-legend-dot wr-legend-dot-bible" />
          Bible study
        </div>
      )}
    </div>
  );
}

function PinIcon() {
  return (
    <svg viewBox="0 0 24 24" className="wr-pin-icon" aria-hidden="true">
      <path
        d="M12 2C7.6 2 4 5.6 4 10c0 6 8 12 8 12s8-6 8-12c0-4.4-3.6-8-8-8z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <circle cx="12" cy="10" r="2.6" fill="currentColor" />
    </svg>
  );
}

function Shelves({ club, myEntries, avgRating, onOpen, onPickSearch, initialShelf }) {
  const [shelf, setShelf] = useState(initialShelf || "Reading");
  const [q, setQ] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");

  const books = club.books.filter((b) => {
    const e = myEntries[b.id];
    const onShelf = shelf === "All" ? true : e?.shelf === shelf;
    const match =
      !q ||
      b.title.toLowerCase().includes(q.toLowerCase()) ||
      b.author.toLowerCase().includes(q.toLowerCase());
    return onShelf && match;
  });

  const inLibrary = (b) =>
    club.books.some(
      (x) =>
        x.title.toLowerCase() === b.title.toLowerCase() &&
        x.author.toLowerCase() === b.author.toLowerCase()
    );

  const [searched, setSearched] = useState("");

  const runSearch = async () => {
    const query = q.trim();
    if (query.length < 2) return;
    setSearching(true);
    setSearchErr("");
    setResults([]);
    setSearched(query);
    try {
      const items = await searchBooksOnline(query);
      setResults(items);
    } catch {
      setSearchErr("Couldn't search right now.");
    } finally {
      setSearching(false);
    }
  };

  const showSearchPanel = searched.length > 0 && searched === q.trim();

  return (
    <div
      className="wr-page wr-shelves-page"
      style={{ backgroundImage: `url(${shelvesImg})` }}
    >
      <div className="wr-seg">
        {["Reading", "Want to read", "Read", "All"].map((s) => (
          <button
            key={s}
            className={`wr-seg-btn ${shelf === s ? "is-on" : ""}`}
            onClick={() => setShelf(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <input
        className="wr-input wr-search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && runSearch()}
        placeholder="Search your shelf, or type a title to add a book"
      />
      {q.trim().length >= 2 && (
        <button
          className="wr-btn wr-btn-gold wr-btn-sm"
          onClick={runSearch}
          disabled={searching}
        >
          {searching ? "Searching…" : `Search online for "${q.trim()}"`}
        </button>
      )}

      {books.length === 0 && !showSearchPanel && (
        <div className="wr-empty">
          <p>
            {shelf === "All"
              ? "The library is empty. Search above to add the first book."
              : `Nothing on ${shelf.toLowerCase()} yet.`}
          </p>
        </div>
      )}

      {books.length > 0 && (
        <ul className="wr-list">
          {books.map((b) => {
            const e = myEntries[b.id] || {};
            const a = avgRating(b.id);
            const pct =
              b.pages && e.pagesRead
                ? Math.min(100, Math.round((e.pagesRead / b.pages) * 100))
                : 0;
            return (
              <li key={b.id}>
                <button className="wr-row-book" onClick={() => onOpen(b.id)}>
                  <Spine book={b} />
                  <div className="wr-row-meta">
                    <div className="wr-row-title">{b.title}</div>
                    <div className="wr-row-author">{b.author}</div>
                    <div className="wr-row-stats">
                      {e.rating ? (
                        <Stars value={e.rating} small readOnly />
                      ) : a ? (
                        <span className="wr-muted">
                          Club {a.avg.toFixed(1)} ★
                        </span>
                      ) : (
                        <span className="wr-muted">Unrated</span>
                      )}
                      {e.shelf === "Reading" && pct > 0 && (
                        <span className="wr-muted"> · {pct}%</span>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {showSearchPanel && (
        <div className="wr-add-panel">
          <div className="wr-eyebrow">Add from search</div>
          {searching && <p className="wr-muted wr-search-status">Searching…</p>}
          {!searching && searchErr && (
            <p className="wr-muted wr-search-status">{searchErr}</p>
          )}
          {!searching && !searchErr && results.length === 0 && (
            <p className="wr-muted wr-search-status">
              No matches for "{q.trim()}".
            </p>
          )}
          {results.length > 0 && (
            <ul className="wr-search-results">
              {results.map((b) => {
                const already = inLibrary(b);
                return (
                  <li key={b.id}>
                    <button
                      className="wr-search-result"
                      disabled={already}
                      onClick={() => !already && onPickSearch(b)}
                    >
                      <span className="wr-search-result-title">
                        {b.title}
                      </span>
                      <span className="wr-muted">
                        {b.author}
                        {b.year ? ` · ${b.year}` : ""}
                        {b.pages ? ` · ${b.pages}p` : ""}
                        {already ? " · already in library" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ============================================================
   SPIN
   ============================================================ */

function Spin({
  club,
  me,
  onSpin,
  onPickBook,
  onOpenBook,
  onGoShelves,
  onStartPoll,
  onCastVote,
  onFinalizePoll,
  onCancelPoll,
}) {
  const [angle, setAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState(null);
  const [checkedMatch, setCheckedMatch] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [addQuery, setAddQuery] = useState("");

  // House-inspired palette, deepened to match the dark academia tone
  const colors = ["#4C1013", "#12301F", "#0B1230", "#5C4419"];

  const wantToReadForGenre = (genre) =>
    club.books.filter(
      (b) =>
        (b.genre === genre || !b.genre) &&
        Object.values(club.entries || {}).some(
          (e) => e[b.id]?.shelf === "Want to read"
        )
    );

  const spin = () => {
    if (spinning || club.poll) return;
    setSpinning(true);
    setResult(null);
    setCandidates([]);
    setAddQuery("");
    setCheckedMatch(false);
    const i = Math.floor(Math.random() * GENRES.length);
    const center = i * 90 + 45;
    const target = 360 * 5 + (360 - center) + angle - (angle % 360);
    setAngle(target);
    setTimeout(() => {
      setSpinning(false);
      const genre = GENRES[i];
      const matches = wantToReadForGenre(genre);
      setResult(genre);
      setCandidates(matches);
      setCheckedMatch(true);
      onSpin(genre);
    }, 4200);
  };

  const addCandidate = (book) => {
    setCandidates((prev) =>
      prev.some((b) => b.id === book.id) ? prev : [...prev, book]
    );
    setAddQuery("");
  };

  const removeCandidate = (bookId) => {
    setCandidates((prev) => prev.filter((b) => b.id !== bookId));
  };

  const searchResults =
    addQuery.trim().length >= 2
      ? club.books
          .filter(
            (b) =>
              !candidates.some((c) => c.id === b.id) &&
              (b.title.toLowerCase().includes(addQuery.toLowerCase()) ||
                b.author.toLowerCase().includes(addQuery.toLowerCase()))
          )
          .slice(0, 6)
      : [];

  const poll = club.poll;
  const totalVotes = poll ? Object.keys(poll.votes || {}).length : 0;
  const myVote = poll ? poll.votes?.[me] : null;

  return (
    <div
      className="wr-page wr-page-center wr-spin-page"
      style={{ backgroundImage: `url(${spinImg})` }}
    >
      <div className="wr-eyebrow">Select your next read</div>

      <div className="wr-wheel-wrap">
        <div className="wr-needle" />
        <div
          className="wr-wheel"
          style={{
            transform: `rotate(${angle}deg)`,
            background: `conic-gradient(${GENRES.map(
              (g, i) => `${colors[i]} ${i * 25}% ${(i + 1) * 25}%`
            ).join(", ")})`,
          }}
        >
          {GENRES.map((g, i) => {
            const wedgeAngle = i * 90 + 45;
            const rad = (wedgeAngle * Math.PI) / 180;
            const radius = 62;
            const x = radius * Math.sin(rad);
            const y = -radius * Math.cos(rad);
            return (
              <span
                key={g}
                className="wr-wheel-label"
                style={{ transform: `translate(${x}px, ${y}px)` }}
              >
                {g}
              </span>
            );
          })}
        </div>
      </div>

      {poll ? (
        <p className="wr-muted wr-center-text">
          A vote is in progress — cast yours below.
        </p>
      ) : (
        <button
          className="wr-btn wr-btn-gold"
          onClick={spin}
          disabled={spinning}
        >
          {spinning ? "Spinning…" : "Spin the wheel"}
        </button>
      )}

      {poll && (
        <div className="wr-poll">
          <div className="wr-eyebrow">
            Vote: next read
          </div>
          <ul className="wr-poll-list">
            {poll.bookIds.map((id) => {
              const b = club.books.find((x) => x.id === id);
              if (!b) return null;
              const count = Object.values(poll.votes || {}).filter(
                (v) => v === id
              ).length;
              const pct = totalVotes ? (count / totalVotes) * 100 : 0;
              const isMine = myVote === id;
              return (
                <li key={id}>
                  <button
                    className={`wr-poll-option ${isMine ? "is-voted" : ""}`}
                    onClick={() => onCastVote(id)}
                  >
                    <Spine book={b} />
                    <div className="wr-poll-meta">
                      <span className="wr-poll-title">{b.title}</span>
                      <span className="wr-muted">{b.author}</span>
                      <div className="wr-bar wr-poll-bar">
                        <div
                          className="wr-bar-fill"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="wr-muted">
                        {count} vote{count === 1 ? "" : "s"}
                        {isMine ? " · your vote" : ""}
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="wr-row">
            <button
              className="wr-btn wr-btn-gold wr-btn-sm"
              onClick={onFinalizePoll}
              disabled={totalVotes === 0}
            >
              Finalize pick
            </button>
            <button
              className="wr-btn wr-btn-ghost wr-btn-sm"
              onClick={onCancelPoll}
            >
              Cancel vote
            </button>
          </div>
        </div>
      )}

      {!poll && result && (
        <div className="wr-result">
          Next up: <strong>{result}</strong>
        </div>
      )}

      {!poll && result && checkedMatch && (
        <div className="wr-spin-match wr-spin-builder">
          {candidates.length > 0 ? (
            <>
              <p className="wr-muted wr-center-text">
                Candidates for your next {result.toLowerCase()} read:
              </p>
              <ul className="wr-poll-list">
                {candidates.map((b) => (
                  <li key={b.id}>
                    <div className="wr-poll-option wr-candidate-row">
                      <button
                        className="wr-candidate-main"
                        onClick={() => onOpenBook(b.id)}
                      >
                        <Spine book={b} />
                        <div className="wr-poll-meta">
                          <span className="wr-poll-title">{b.title}</span>
                          <span className="wr-muted">{b.author}</span>
                        </div>
                      </button>
                      <button
                        className="wr-candidate-remove"
                        onClick={() => removeCandidate(b.id)}
                        aria-label={`Remove ${b.title}`}
                      >
                        ×
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="wr-empty-line wr-center-text">
              Nothing on your Want to Read shelf matches {result} yet. Search
              below to add candidates, or add a new book to Shelves.
            </p>
          )}

          <label className="wr-label wr-candidate-add-label">
            Add a book to the vote
          </label>
          <input
            className="wr-input"
            value={addQuery}
            onChange={(e) => setAddQuery(e.target.value)}
            placeholder="Search your library"
          />
          {searchResults.length > 0 && (
            <ul className="wr-poll-list wr-candidate-search-results">
              {searchResults.map((b) => (
                <li key={b.id}>
                  <button
                    className="wr-poll-option"
                    onClick={() => addCandidate(b)}
                  >
                    <Spine book={b} />
                    <div className="wr-poll-meta">
                      <span className="wr-poll-title">{b.title}</span>
                      <span className="wr-muted">{b.author}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="wr-row wr-candidate-actions">
            {candidates.length === 1 && (
              <button
                className="wr-btn wr-btn-ghost wr-btn-sm"
                onClick={() => onPickBook(candidates[0].id)}
              >
                Make this the club pick
              </button>
            )}
            <button
              className="wr-btn wr-btn-gold wr-btn-sm"
              onClick={() =>
                onStartPoll(
                  result,
                  candidates.map((b) => b.id)
                )
              }
              disabled={candidates.length === 0}
            >
              Start a vote
            </button>
          </div>

          <button
            className="wr-btn wr-btn-ghost wr-btn-sm"
            onClick={onGoShelves}
          >
            Add a new book to Shelves
          </button>
        </div>
      )}

      {!poll && club.lastSpin && !result && (
        <p className="wr-muted wr-center-text wr-lastpick-box">
          Last pick: {club.lastSpin.genre}
        </p>
      )}
    </div>
  );
}

/* ============================================================
   CLUB
   ============================================================ */

/* ============================================================
   DISCUSS
   ============================================================ */

function Discuss({ club, me, onAddPoint, onAddReply, onRemovePoint, onOpenBook }) {
  const [text, setText] = useState("");
  const [bookId, setBookId] = useState("");
  const [openReplyFor, setOpenReplyFor] = useState(null);
  const [replyText, setReplyText] = useState("");

  const bookFor = (id) => club.books.find((b) => b.id === id) || null;

  const clubReadBooks = club.books.filter((b) =>
    Object.values(club.entries || {}).some(
      (e) => e[b.id]?.shelf === "Reading" || e[b.id]?.shelf === "Read"
    )
  );

  const submit = () => {
    if (!text.trim()) return;
    onAddPoint(text, bookId || null);
    setText("");
    setBookId("");
  };

  const submitReply = (discussionId) => {
    if (!replyText.trim()) return;
    onAddReply(discussionId, replyText);
    setReplyText("");
    setOpenReplyFor(null);
  };

  const items = club.discussion || [];

  return (
    <div className="wr-page">
      <section className="wr-card wr-discuss-compose">
        <div className="wr-eyebrow">Start a discussion point</div>
        <textarea
          className="wr-input wr-textarea"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What do you want the group to talk about?"
        />
        <label className="wr-label">
          Which book? <span className="wr-muted">(optional)</span>
        </label>
        <select
          className="wr-input wr-select"
          value={bookId}
          onChange={(e) => setBookId(e.target.value)}
        >
          <option value="">General discussion</option>
          {clubReadBooks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
        <p className="wr-muted wr-discuss-hint">
          Only books the club is reading or has finished show up here.
        </p>
        <button className="wr-btn wr-btn-gold wr-btn-sm" onClick={submit}>
          Post
        </button>
      </section>

      {items.length === 0 ? (
        <div className="wr-empty">
          <p>No discussion points yet. Start one above for the next meeting.</p>
        </div>
      ) : (
        <ul className="wr-discuss-list">
          {items.map((item) => {
            const book = bookFor(item.bookId);
            const color = book ? spineColor(book.title) : "var(--gold)";
            return (
              <li
                key={item.id}
                className="wr-discuss-item"
                style={{ borderLeftColor: color }}
              >
                <div className="wr-discuss-head">
                  {book ? (
                    <button
                      className="wr-discuss-book-chip"
                      style={{ background: color }}
                      onClick={() => onOpenBook(book.id)}
                    >
                      {book.title}
                    </button>
                  ) : (
                    <span className="wr-discuss-book-chip wr-discuss-general">
                      General
                    </span>
                  )}
                  <span className="wr-muted">{timeAgo(item.ts)}</span>
                </div>
                <p className="wr-discuss-text">{item.text}</p>
                <div className="wr-discuss-meta">
                  <span className="wr-muted">— {item.who}</span>
                  {item.who === me && (
                    <button
                      className="wr-discuss-remove"
                      onClick={() => onRemovePoint(item.id)}
                    >
                      Remove
                    </button>
                  )}
                </div>

                {item.replies?.length > 0 && (
                  <ul className="wr-discuss-replies">
                    {item.replies.map((r) => (
                      <li key={r.id} className="wr-discuss-reply">
                        <span className="wr-reply-who">{r.who}</span>
                        <span className="wr-reply-text">{r.text}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {openReplyFor === item.id ? (
                  <div className="wr-discuss-reply-form">
                    <input
                      className="wr-input"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) =>
                        e.key === "Enter" && submitReply(item.id)
                      }
                      placeholder="Write a reply"
                      autoFocus
                    />
                    <div className="wr-row">
                      <button
                        className="wr-btn wr-btn-gold wr-btn-sm"
                        onClick={() => submitReply(item.id)}
                      >
                        Reply
                      </button>
                      <button
                        className="wr-btn wr-btn-ghost wr-btn-sm"
                        onClick={() => {
                          setOpenReplyFor(null);
                          setReplyText("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="wr-btn wr-btn-ghost wr-btn-sm"
                    onClick={() => setOpenReplyFor(item.id)}
                  >
                    Reply
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ClubTab({ club, members, me, currentBook, onPick, onOpen, onSetAvatarColor, onRemoveMember, onLeaveClub }) {
  const [picking, setPicking] = useState(false);
  const [pickingColor, setPickingColor] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(null);

  const statsFor = (name) => {
    const e = club.entries?.[name] || {};
    const vals = Object.values(e);
    const read = vals.filter((x) => x.shelf === "Read").length;
    const rated = vals.filter((x) => x.rating);
    const avg = rated.length
      ? (rated.reduce((a, b) => a + b.rating, 0) / rated.length).toFixed(1)
      : "–";
    return { read, avg, reviews: vals.filter((x) => x.review?.trim()).length };
  };

  return (
    <div className="wr-page">
      <section className="wr-card">
        <div className="wr-eyebrow">Club pick</div>
        {currentBook && !picking ? (
          <>
            <p className="wr-pick-inline">
              {currentBook.title} <span className="wr-muted">by {currentBook.author}</span>
            </p>
            <button
              className="wr-btn wr-btn-ghost wr-btn-sm"
              onClick={() => setPicking(true)}
            >
              Choose a different book
            </button>
          </>
        ) : club.books.length === 0 ? (
          <p className="wr-empty-line">Add a book first, then set it as the pick.</p>
        ) : (
          <>
            <ul className="wr-pick-list">
              {club.books.map((b) => (
                <li key={b.id}>
                  <button
                    className="wr-pick-option"
                    onClick={() => {
                      onPick(b.id);
                      setPicking(false);
                    }}
                  >
                    <span>{b.title}</span>
                    <span className="wr-muted">{b.author}</span>
                  </button>
                </li>
              ))}
            </ul>
            {currentBook && (
              <button
                className="wr-btn wr-btn-ghost wr-btn-sm"
                onClick={() => setPicking(false)}
              >
                Cancel
              </button>
            )}
          </>
        )}
      </section>

      <section className="wr-card">
        <div className="wr-eyebrow">Members</div>
        <ul className="wr-members">
          {members.map((name) => {
            const s = statsFor(name);
            const isMe = name === me;
            const avatarColor = club.avatarColors?.[name] || spineColor(name);
            return (
              <li key={name} className="wr-member">
                <button
                  className="wr-avatar"
                  style={{
                    background: avatarColor,
                    cursor: isMe ? "pointer" : "default",
                  }}
                  onClick={() => isMe && setPickingColor((v) => !v)}
                  disabled={!isMe}
                  aria-label={isMe ? "Change your avatar color" : undefined}
                >
                  {name[0]?.toUpperCase()}
                </button>
                <div className="wr-member-info">
                  <div className="wr-member-name">
                    {name}
                    {isMe ? " (you)" : ""}
                  </div>
                  <div className="wr-muted">
                    {s.read} read · {s.reviews} review{s.reviews === 1 ? "" : "s"} · avg {s.avg} ★
                  </div>
                  {isMe && pickingColor && (
                    <div className="wr-swatch-row">
                      {PROFILE_COLORS.map((c) => (
                        <button
                          key={c}
                          className={`wr-swatch ${
                            avatarColor === c ? "is-on" : ""
                          }`}
                          style={{ background: c }}
                          onClick={() => {
                            onSetAvatarColor(c);
                            setPickingColor(false);
                          }}
                          aria-label={`Choose color ${c}`}
                        />
                      ))}
                    </div>
                  )}
                  {confirmRemove === name ? (
                    <div className="wr-row wr-member-confirm">
                      <button
                        className="wr-btn wr-btn-danger wr-btn-sm"
                        onClick={() => {
                          if (isMe) onLeaveClub();
                          else onRemoveMember(name);
                          setConfirmRemove(null);
                        }}
                      >
                        {isMe ? "Confirm leave" : "Confirm remove"}
                      </button>
                      <button
                        className="wr-btn wr-btn-ghost wr-btn-sm"
                        onClick={() => setConfirmRemove(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      className="wr-member-leave"
                      onClick={() => setConfirmRemove(name)}
                    >
                      {isMe ? "Leave the club" : "Remove"}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="wr-card">
        <div className="wr-eyebrow">Highest rated</div>
        {(() => {
          const scored = club.books
            .map((b) => {
              const vals = Object.values(club.entries || {})
                .map((e) => e[b.id]?.rating)
                .filter(Boolean);
              return vals.length
                ? { b, avg: vals.reduce((x, y) => x + y, 0) / vals.length, n: vals.length }
                : null;
            })
            .filter(Boolean)
            .sort((x, y) => y.avg - x.avg)
            .slice(0, 5);
          if (!scored.length)
            return <p className="wr-empty-line">Nothing rated yet.</p>;
          return (
            <ol className="wr-rank">
              {scored.map(({ b, avg, n }) => (
                <li key={b.id}>
                  <button className="wr-rank-row" onClick={() => onOpen(b.id)}>
                    <span className="wr-rank-title">{b.title}</span>
                    <span className="wr-rank-score">
                      {avg.toFixed(1)} ★ <span className="wr-muted">({n})</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          );
        })()}
      </section>
    </div>
  );
}

/* ============================================================
   ADD BOOK
   ============================================================ */

function AddBook({ onAdd, onClose, initial }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [manual, setManual] = useState(false);

  const [title, setTitle] = useState(initial?.title || "");
  const [author, setAuthor] = useState(initial?.author || "");
  const [pages, setPages] = useState(initial?.pages ? String(initial.pages) : "");
  const [genre, setGenre] = useState("");
  const [shelf, setShelfChoice] = useState("Want to read");
  const [err, setErr] = useState("");

  const picked = title.trim().length > 0;

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 2) return;
    setSearching(true);
    setSearchErr("");
    setResults([]);
    try {
      const items = await searchBooksOnline(q);
      setResults(items);
      if (items.length === 0) {
        setSearchErr("No matches. Try a different search, or add it by hand.");
      }
    } catch {
      setSearchErr("Couldn't search right now. You can add it by hand instead.");
    } finally {
      setSearching(false);
    }
  };

  const pick = (b) => {
    setTitle(b.title);
    setAuthor(b.author);
    setPages(b.pages ? String(b.pages) : "");
    setResults([]);
  };

  const startOver = () => {
    setTitle("");
    setAuthor("");
    setPages("");
    setGenre("");
    setShelfChoice("Want to read");
    setQuery("");
    setResults([]);
    setManual(false);
    setErr("");
  };

  const submit = () => {
    if (!title.trim()) return setErr("A title is required.");
    if (!author.trim()) return setErr("An author is required.");
    onAdd({
      title: title.trim(),
      author: author.trim(),
      pages: parseInt(pages, 10) || null,
      genre: genre || null,
      shelf,
    });
  };

  return (
    <div className="wr-sheet-bg" onClick={onClose}>
      <div className="wr-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="wr-sheet-grab" />
        <h2 className="wr-sheet-title">Add a book</h2>

        {!manual && !picked && (
          <>
            <label className="wr-label">Search by title or author</label>
            <div className="wr-search-row">
              <input
                className="wr-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && runSearch()}
                placeholder="Yesteryear, Caro Claire Burke..."
                autoFocus
              />
              <button
                className="wr-btn wr-btn-gold wr-btn-sm wr-search-btn"
                onClick={runSearch}
                disabled={query.trim().length < 2 || searching}
              >
                Search
              </button>
            </div>

            {searching && <p className="wr-muted wr-search-status">Searching…</p>}
            {!searching && searchErr && (
              <p className="wr-muted wr-search-status">{searchErr}</p>
            )}

            {results.length > 0 && (
              <ul className="wr-search-results">
                {results.map((b) => (
                  <li key={b.id}>
                    <button className="wr-search-result" onClick={() => pick(b)}>
                      <span className="wr-search-result-title">{b.title}</span>
                      <span className="wr-muted">
                        {b.author}
                        {b.year ? ` · ${b.year}` : ""}
                        {b.pages ? ` · ${b.pages}p` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <button
              className="wr-btn wr-btn-ghost wr-btn-sm"
              onClick={() => setManual(true)}
            >
              Can't find it? Add by hand
            </button>
          </>
        )}

        {(manual || picked) && (
          <>
            {picked && !manual && (
              <button
                className="wr-btn wr-btn-ghost wr-btn-sm wr-search-again"
                onClick={startOver}
              >
                ← Search again
              </button>
            )}

            <label className="wr-label">Title</label>
            <input
              className="wr-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />

            <label className="wr-label">Author</label>
            <input
              className="wr-input"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
            />

            <label className="wr-label">
              Pages <span className="wr-muted">(optional)</span>
            </label>
            <input
              className="wr-input"
              inputMode="numeric"
              value={pages}
              onChange={(e) => setPages(e.target.value.replace(/\D/g, ""))}
            />

            <label className="wr-label">Status</label>
            <div className="wr-seg wr-seg-tight">
              {SHELVES.map((s) => (
                <button
                  key={s}
                  className={`wr-seg-btn ${shelf === s ? "is-on" : ""}`}
                  onClick={() => setShelfChoice(s)}
                >
                  {s}
                </button>
              ))}
            </div>

            <label className="wr-label">
              Genre <span className="wr-muted">(optional)</span>
            </label>
            <div className="wr-genre-row">
              {GENRES.map((g) => (
                <button
                  key={g}
                  className={`wr-genre ${genre === g ? "is-on" : ""}`}
                  onClick={() => setGenre(genre === g ? "" : g)}
                >
                  {g}
                </button>
              ))}
            </div>

            {err && <p className="wr-err">{err}</p>}

            <div className="wr-row">
              <button className="wr-btn wr-btn-gold" onClick={submit}>
                Add to library
              </button>
              <button className="wr-btn wr-btn-ghost" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ============================================================
   BOOK DETAIL
   ============================================================ */

function BookSheet({
  book,
  club,
  me,
  entry,
  avg,
  isClubPick,
  onClose,
  onShelf,
  onRate,
  onReview,
  onProgress,
  onPick,
  onEditDetails,
  onRemove,
}) {
  const [review, setReviewText] = useState(entry.review || "");
  const [pages, setPages] = useState(entry.pagesRead || 0);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const [dTitle, setDTitle] = useState(book?.title || "");
  const [dAuthor, setDAuthor] = useState(book?.author || "");
  const [dPages, setDPages] = useState(book?.pages ? String(book.pages) : "");
  const [dGenre, setDGenre] = useState(book?.genre || "");
  const [detailsErr, setDetailsErr] = useState("");

  useEffect(() => {
    setReviewText(entry.review || "");
    setPages(entry.pagesRead || 0);
    setEditingDetails(false);
    setDTitle(book?.title || "");
    setDAuthor(book?.author || "");
    setDPages(book?.pages ? String(book.pages) : "");
    setDGenre(book?.genre || "");
    setDetailsErr("");
  }, [book?.id]);

  if (!book) return null;

  const others = Object.entries(club.entries || {})
    .filter(([name, e]) => name !== me && (e[book.id]?.review || e[book.id]?.rating))
    .map(([name, e]) => ({ name, ...e[book.id] }));

  const saveDetails = () => {
    if (!dTitle.trim()) return setDetailsErr("A title is required.");
    if (!dAuthor.trim()) return setDetailsErr("An author is required.");
    onEditDetails({
      title: dTitle.trim(),
      author: dAuthor.trim(),
      pages: parseInt(dPages, 10) || null,
      genre: dGenre || null,
    });
    setEditingDetails(false);
  };

  const cancelDetails = () => {
    setDTitle(book.title || "");
    setDAuthor(book.author || "");
    setDPages(book.pages ? String(book.pages) : "");
    setDGenre(book.genre || "");
    setDetailsErr("");
    setEditingDetails(false);
  };

  return (
    <div className="wr-sheet-bg" onClick={onClose}>
      <div className="wr-sheet wr-sheet-tall" onClick={(e) => e.stopPropagation()}>
        <div className="wr-sheet-grab" />

        {editingDetails ? (
          <div className="wr-detail-edit">
            <label className="wr-label">Title</label>
            <input
              className="wr-input"
              value={dTitle}
              onChange={(e) => setDTitle(e.target.value)}
            />
            <label className="wr-label">Author</label>
            <input
              className="wr-input"
              value={dAuthor}
              onChange={(e) => setDAuthor(e.target.value)}
            />
            <label className="wr-label">
              Pages <span className="wr-muted">(optional)</span>
            </label>
            <input
              className="wr-input"
              inputMode="numeric"
              value={dPages}
              onChange={(e) => setDPages(e.target.value.replace(/\D/g, ""))}
            />
            <label className="wr-label">
              Genre <span className="wr-muted">(optional)</span>
            </label>
            <div className="wr-genre-row">
              {GENRES.map((g) => (
                <button
                  key={g}
                  className={`wr-genre ${dGenre === g ? "is-on" : ""}`}
                  onClick={() => setDGenre(dGenre === g ? "" : g)}
                >
                  {g}
                </button>
              ))}
            </div>
            {detailsErr && <p className="wr-err">{detailsErr}</p>}
            <div className="wr-row">
              <button className="wr-btn wr-btn-gold wr-btn-sm" onClick={saveDetails}>
                Save
              </button>
              <button className="wr-btn wr-btn-ghost wr-btn-sm" onClick={cancelDetails}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="wr-detail-head">
              <Spine book={book} large />
              <div>
                <h2 className="wr-detail-title">{book.title}</h2>
                <p className="wr-detail-author">{book.author}</p>
                <p className="wr-muted">
                  {book.pages ? `${book.pages} pages` : "Length not set"}
                  {book.genre ? ` · ${book.genre}` : ""}
                </p>
                {avg && (
                  <p className="wr-muted">
                    Club average {avg.avg.toFixed(1)} ★ from {avg.count}
                  </p>
                )}
              </div>
            </div>
            <button
              className="wr-btn wr-btn-ghost wr-btn-sm wr-edit-details-btn"
              onClick={() => setEditingDetails(true)}
            >
              Edit details
            </button>
          </>
        )}

        <div className="wr-seg wr-seg-tight">
          {SHELVES.map((s) => (
            <button
              key={s}
              className={`wr-seg-btn ${entry.shelf === s ? "is-on" : ""}`}
              onClick={() => onShelf(s)}
            >
              {s}
            </button>
          ))}
        </div>

        {book.pages && entry.shelf !== "Want to read" && (
          <div className="wr-block">
            <label className="wr-label">
              Page {pages} of {book.pages}
            </label>
            <input
              type="range"
              className="wr-range"
              min={0}
              max={book.pages}
              value={pages}
              onChange={(e) => setPages(parseInt(e.target.value, 10))}
              onMouseUp={() => onProgress(pages)}
              onTouchEnd={() => onProgress(pages)}
            />
          </div>
        )}

        <div className="wr-block">
          <label className="wr-label">Your rating</label>
          <Stars value={entry.rating || 0} onChange={onRate} />
        </div>

        <div className="wr-block">
          <label className="wr-label">Your review</label>
          <textarea
            className="wr-input wr-textarea"
            rows={4}
            value={review}
            onChange={(e) => setReviewText(e.target.value)}
            placeholder="What did you think?"
          />
          <button
            className="wr-btn wr-btn-gold wr-btn-sm"
            onClick={() => onReview(review)}
          >
            Save review
          </button>
        </div>

        {others.length > 0 && (
          <div className="wr-block">
            <div className="wr-eyebrow">What the club said</div>
            {others.map((o) => (
              <div key={o.name} className="wr-other">
                <div className="wr-other-head">
                  <span className="wr-other-name">{o.name}</span>
                  {o.rating && <Stars value={o.rating} small readOnly />}
                </div>
                {o.review && <p className="wr-other-text">{o.review}</p>}
              </div>
            ))}
          </div>
        )}

        <div className="wr-row wr-row-end">
          {!isClubPick && (
            <button className="wr-btn wr-btn-ghost wr-btn-sm" onClick={onPick}>
              Make this the club pick
            </button>
          )}
          {confirmRemove ? (
            <button className="wr-btn wr-btn-danger wr-btn-sm" onClick={onRemove}>
              Remove for everyone
            </button>
          ) : (
            <button
              className="wr-btn wr-btn-quiet wr-btn-sm"
              onClick={() => setConfirmRemove(true)}
            >
              Remove
            </button>
          )}
        </div>

        <button className="wr-btn wr-btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/* ============================================================
   SMALL PIECES
   ============================================================ */

function Spine({ book, large }) {
  const label = book.title;
  const baseSize = large ? 8.5 : 7;
  const minSize = large ? 5.5 : 4.6;
  const comfortableChars = large ? 13 : 10;
  const fontSize =
    label.length > comfortableChars
      ? Math.max(minSize, baseSize * (comfortableChars / label.length))
      : baseSize;

  return (
    <div
      className={`wr-spine ${large ? "wr-spine-lg" : ""}`}
      style={{ background: spineColor(book.title) }}
    >
      <span
        className="wr-spine-text"
        style={{ fontSize: `${fontSize}px` }}
        title={book.title}
      >
        {label}
      </span>
    </div>
  );
}

function Stars({ value, onChange, small, readOnly }) {
  return (
    <div className={`wr-stars ${small ? "wr-stars-sm" : ""}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          className={`wr-star ${n <= value ? "is-on" : ""}`}
          onClick={readOnly ? undefined : () => onChange(n)}
          disabled={readOnly}
          aria-label={`${n} star${n === 1 ? "" : "s"}`}
        >
          ★
        </button>
      ))}
    </div>
  );
}

/* ============================================================
   STYLES
   ============================================================ */

function Styles() {
  return (
    <style>{`
    .wr-root {
      --plum: #1B1020;
      --plum-2: #2A1B33;
      --oxblood: #5C1F26;
      --gold: #C9A227;
      --parchment: #EDE3CF;
      --muted: #9A8AA6;
      position: relative;
      min-height: 100vh;
      background:
        radial-gradient(120% 70% at 50% 0%, #2E1B38 0%, var(--plum) 60%),
        var(--plum);
      color: var(--parchment);
      font-family: 'Cormorant Garamond', Georgia, serif;
      font-size: 17px;
      display: flex;
      flex-direction: column;
      max-width: 480px;
      margin: 0 auto;
      overflow-x: hidden;
    }
    .wr-root * { box-sizing: border-box; }
    .wr-center { align-items: center; justify-content: center; }
    .wr-loading { font-family: 'Cinzel', serif; letter-spacing: .1em; color: var(--gold); }

    .wr-header {
      padding: 22px 20px 14px;
      text-align: center;
      border-bottom: 1px solid rgba(201,162,39,.22);
    }
    .wr-mark {
      font-family: 'Cinzel', serif;
      font-size: 21px;
      letter-spacing: .14em;
      color: var(--gold);
      text-transform: uppercase;
    }
    .wr-sub { font-size: 14px; color: var(--muted); margin-top: 4px; letter-spacing: .04em; }

    .wr-main { flex: 1; overflow-y: auto; padding-bottom: 88px; }
    .wr-page { padding: 18px 18px 24px; }
    .wr-shelves-page {
      position: relative;
      min-height: 100vh;
      background-size: cover;
      background-repeat: no-repeat;
      background-position: center 32%;
      background-color: #14100E;
    }
    .wr-shelves-page::before {
      content: "";
      position: absolute; inset: 0;
      background: linear-gradient(180deg, rgba(10,7,6,.86) 0%, rgba(10,7,6,.62) 38%, rgba(10,7,6,.62) 70%, rgba(10,7,6,.9) 100%);
      z-index: -1;
    }
    .wr-shelves-page .wr-seg {
      background: rgba(10,7,6,.5); border-radius: 5px; padding: 5px;
    }
    .wr-shelves-page .wr-search {
      background: rgba(10,7,6,.5);
    }
    .wr-shelves-page .wr-empty {
      background: rgba(10,7,6,.5); border-radius: 5px; padding: 20px 16px;
    }
    .wr-shelves-page .wr-add-panel {
      background: rgba(10,7,6,.5); border-radius: 5px; padding: 14px;
    }
    .wr-spin-page {
      position: relative;
      min-height: 100vh;
      background-size: cover;
      background-repeat: no-repeat;
      background-position: center 38%;
      background-color: #14100E;
    }
    .wr-spin-page::before {
      content: "";
      position: absolute; inset: 0;
      background: linear-gradient(180deg, rgba(10,7,6,.82) 0%, rgba(10,7,6,.55) 35%, rgba(10,7,6,.55) 65%, rgba(10,7,6,.88) 100%);
      z-index: -1;
    }
    .wr-spin-page .wr-eyebrow { text-shadow: 0 1px 4px rgba(0,0,0,.9); }
    .wr-spin-page .wr-result { text-shadow: 0 1px 4px rgba(0,0,0,.9); }
    .wr-lastpick-box {
      background: rgba(10,7,6,.55); border-radius: 5px;
      padding: 8px 14px; display: inline-block;
    }
    .wr-spin-match {
      display: flex; flex-direction: column; align-items: center; gap: 10px;
      background: rgba(10,7,6,.55); border-radius: 6px;
      padding: 16px; width: 100%; max-width: 300px;
    }
    .wr-spin-match-book {
      display: flex; align-items: center; gap: 12px; width: 100%;
      background: none; border: none; cursor: pointer; text-align: left;
      color: var(--parchment); padding: 0;
    }
    .wr-spin-match-title {
      font-family: 'Cormorant Garamond', serif; font-size: 17px; line-height: 1.3;
    }
    .wr-spin-empty { padding: 4px 0; background: none; }

    .wr-poll {
      width: 100%; max-width: 320px;
      background: rgba(10,7,6,.55); border-radius: 6px;
      padding: 16px;
    }
    .wr-poll-list { list-style: none; padding: 0; margin: 10px 0 0; }
    .wr-poll-option {
      width: 100%; display: flex; gap: 12px; align-items: center;
      padding: 10px 6px; background: none; cursor: pointer; text-align: left;
      border: none; border-bottom: 1px solid rgba(201,162,39,.14);
      color: var(--parchment); border-radius: 4px;
    }
    .wr-poll-option:last-child { border-bottom: none; }
    .wr-poll-option:hover { background: rgba(201,162,39,.08); }
    .wr-poll-option.is-voted {
      background: rgba(201,162,39,.14);
      box-shadow: inset 0 0 0 1px rgba(201,162,39,.4);
    }
    .wr-poll-meta { flex: 1; min-width: 0; }
    .wr-poll-title {
      display: block; font-family: 'Cormorant Garamond', serif;
      font-size: 17px; line-height: 1.25;
    }
    .wr-poll-bar { margin: 6px 0 3px; height: 5px; }

    .wr-spin-builder { max-width: 320px; }
    .wr-candidate-row { padding: 0; display: flex; align-items: stretch; }
    .wr-candidate-main {
      flex: 1; display: flex; gap: 12px; align-items: center;
      padding: 10px 6px; background: none; border: none; cursor: pointer;
      text-align: left; color: var(--parchment);
    }
    .wr-candidate-remove {
      flex: none; width: 28px; background: none; border: none; cursor: pointer;
      color: var(--muted); font-size: 20px; line-height: 1;
    }
    .wr-candidate-remove:hover { color: #E58A8A; }
    .wr-candidate-add-label { margin-top: 16px; text-align: left; }
    .wr-candidate-search-results { margin-top: 6px; }
    .wr-candidate-actions { justify-content: center; margin-top: 14px; }
    .wr-page-center { display: flex; flex-direction: column; align-items: center; gap: 20px; }
    .wr-center-text { text-align: center; }

    .wr-eyebrow {
      font-family: 'Cinzel', serif;
      font-size: 11px;
      letter-spacing: .2em;
      text-transform: uppercase;
      color: var(--gold);
      margin-bottom: 12px;
    }

    .wr-card, .wr-pick {
      background: rgba(10,7,6,.5);
      border: 1px solid rgba(201,162,39,.18);
      border-radius: 4px;
      padding: 16px;
      margin-bottom: 16px;
    }

    /* welcome */
    .wr-welcome { padding: 60px 28px; text-align: center; }
    .wr-crest { color: var(--gold); font-size: 30px; margin-bottom: 8px; }
    .wr-welcome-title {
      font-family: 'Cinzel', serif; font-size: 27px; letter-spacing: .12em; line-height: 1.25;
      color: var(--gold); margin: 0 0 14px; text-transform: uppercase;
    }
    .wr-welcome-copy { color: var(--parchment); opacity: .85; line-height: 1.5; margin-bottom: 28px; }

    /* forms */
    .wr-label {
      display: block; font-family: 'Cinzel', serif; font-size: 11px;
      letter-spacing: .14em; text-transform: uppercase; color: var(--muted);
      margin: 14px 0 6px; text-align: left;
    }
    .wr-input {
      width: 100%; padding: 12px 14px; font-size: 17px;
      font-family: 'Cormorant Garamond', serif;
      background: rgba(0,0,0,.28); color: var(--parchment);
      border: 1px solid rgba(201,162,39,.28); border-radius: 3px;
      outline: none;
    }
    .wr-input:focus { border-color: var(--gold); box-shadow: 0 0 0 2px rgba(201,162,39,.2); }
    .wr-textarea { resize: vertical; line-height: 1.45; margin-bottom: 10px; }
    .wr-search { margin: 12px 0 16px; }
    .wr-err { color: #E58A8A; font-size: 15px; margin: 10px 0 0; }

    /* buttons */
    .wr-btn {
      display: inline-block; width: 100%; margin-top: 16px;
      padding: 13px 18px; border-radius: 3px; cursor: pointer;
      font-family: 'Cinzel', serif; font-size: 12px;
      letter-spacing: .16em; text-transform: uppercase;
      border: 1px solid var(--gold); background: transparent; color: var(--gold);
      transition: background .18s ease, color .18s ease;
    }
    .wr-btn-gold { background: var(--gold); color: #2A1B0A; border-color: var(--gold); font-weight: 600; }
    .wr-btn-gold:hover { background: #DCB63B; }
    .wr-btn-ghost:hover { background: rgba(201,162,39,.12); }
    .wr-btn-quiet { border-color: rgba(154,138,166,.4); color: var(--muted); }
    .wr-btn-danger { border-color: #8E3A3A; background: #6B2028; color: #F3DADA; }
    .wr-btn-sm { width: auto; padding: 9px 14px; font-size: 11px; margin-top: 12px; }
    .wr-btn:disabled { opacity: .5; cursor: default; }
    .wr-row { display: flex; gap: 10px; flex-wrap: wrap; }
    .wr-row-end { justify-content: space-between; margin-top: 8px; }

    /* segmented control */
    .wr-seg { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
    .wr-seg-tight { margin: 16px 0 4px; }
    .wr-seg-btn {
      flex: 1; white-space: nowrap; padding: 9px 10px; cursor: pointer;
      font-family: 'Cinzel', serif; font-size: 10.5px; letter-spacing: .1em;
      text-transform: uppercase;
      background: transparent; color: var(--muted);
      border: 1px solid rgba(201,162,39,.2); border-radius: 3px;
    }
    .wr-seg-btn.is-on { background: var(--oxblood); color: var(--parchment); border-color: var(--gold); }

    /* spines */
    .wr-spine {
      width: 34px; height: 52px; flex: none; border-radius: 2px;
      border-right: 3px solid rgba(0,0,0,.35);
      box-shadow: inset -6px 0 10px rgba(0,0,0,.3), 0 2px 6px rgba(0,0,0,.4);
      display: flex; align-items: center; justify-content: center;
      overflow: hidden; position: relative;
    }
    .wr-spine::after {
      content: ""; position: absolute; inset: 4px 5px;
      border: 1px solid rgba(201,162,39,.45); border-radius: 1px;
    }
    .wr-spine-lg { width: 54px; height: 82px; }
    .wr-spine-text {
      font-family: 'Cinzel', serif; font-size: 7px; letter-spacing: .06em;
      color: rgba(237,227,207,.9); writing-mode: vertical-rl;
      text-align: center; padding: 6px 0; height: 100%; max-width: 100%;
      overflow: hidden; text-transform: uppercase;
      white-space: nowrap; text-overflow: ellipsis;
    }
    .wr-spine-lg .wr-spine-text { font-size: 8.5px; }

    /* club pick */
    .wr-pick-book {
      display: flex; gap: 14px; align-items: center; width: 100%;
      background: none; border: none; padding: 0; cursor: pointer; text-align: left;
    }
    .wr-pick-title { font-size: 21px; color: var(--parchment); line-height: 1.15; }
    .wr-pick-author { color: var(--muted); font-style: italic; }
    .wr-pick-inline { font-size: 19px; margin: 0; }
    .wr-chip {
      display: inline-block; margin-top: 6px; padding: 2px 9px;
      font-family: 'Cinzel', serif; font-size: 9.5px; letter-spacing: .12em;
      text-transform: uppercase; color: var(--gold);
      border: 1px solid rgba(201,162,39,.4); border-radius: 999px;
    }
    .wr-pick-list { list-style: none; padding: 0; margin: 0; max-height: 280px; overflow-y: auto; }
    .wr-pick-option {
      width: 100%; display: flex; justify-content: space-between; gap: 10px;
      padding: 11px 4px; background: none; cursor: pointer; text-align: left;
      border: none; border-bottom: 1px solid rgba(201,162,39,.14);
      color: var(--parchment); font-family: 'Cormorant Garamond', serif; font-size: 16px;
    }
    .wr-pick-option:hover { background: rgba(201,162,39,.08); }

    /* progress */
    .wr-progress-list { margin-top: 18px; display: flex; flex-direction: column; gap: 10px; }
    .wr-progress-row { display: flex; align-items: center; gap: 10px; font-size: 15px; }
    .wr-progress-name { width: 78px; flex: none; color: var(--parchment); opacity: .9;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wr-progress-pct { width: 38px; flex: none; text-align: right; color: var(--muted); font-size: 13px; }
    .wr-bar { flex: 1; height: 6px; background: rgba(0,0,0,.4); border-radius: 999px; overflow: hidden; }
    .wr-bar-fill {
      height: 100%; border-radius: 999px;
      background: linear-gradient(90deg, var(--oxblood), var(--gold));
      transition: width .5s ease;
    }

    /* lists */
    .wr-list { list-style: none; padding: 0; margin: 0; }
    .wr-row-book {
      width: 100%; display: flex; gap: 14px; align-items: center;
      padding: 13px 4px; background: none; cursor: pointer; text-align: left;
      border: none; border-bottom: 1px solid rgba(201,162,39,.14);
      color: inherit;
    }
    .wr-shelves-page .wr-row-book { text-shadow: 0 1px 4px rgba(0,0,0,.9); }
    .wr-row-book:hover { background: rgba(201,162,39,.06); }
    .wr-shelves-page .wr-list {
      background: rgba(0,0,0,.45); border-radius: 4px; padding: 0 8px;
    }
    .wr-row-title { font-size: 18px; line-height: 1.2; }
    .wr-row-author { color: var(--muted); font-style: italic; font-size: 15px; }
    .wr-row-stats { margin-top: 3px; font-size: 13px; }

    /* feed */
    .wr-feed { list-style: none; padding: 0; margin: 0; }
    .wr-feed-item {
      padding: 9px 0; border-bottom: 1px solid rgba(201,162,39,.1);
      font-size: 16px; line-height: 1.35;
    }
    .wr-feed-item:last-child { border-bottom: none; }
    .wr-feed-who { color: var(--gold); }
    .wr-feed-time { display: block; font-size: 12px; color: var(--muted); margin-top: 2px; }
    .wr-meeting-card { }
    .wr-monthcal {
      position: relative;
      background-color: #14100E;
      background-size: cover;
      background-position: 45% 42%;
      border: 1px solid rgba(201,162,39,.28);
      border-radius: 6px;
      padding: 14px 12px 12px;
      margin-bottom: 4px;
      overflow: hidden;
      box-shadow: inset 0 0 0 1px rgba(0,0,0,.2);
    }
    .wr-monthcal::before {
      content: "";
      position: absolute; inset: 0;
      background: linear-gradient(180deg, rgba(10,7,6,.72) 0%, rgba(10,7,6,.58) 55%, rgba(10,7,6,.78) 100%);
    }
    .wr-monthcal-head, .wr-monthcal-grid { position: relative; z-index: 1; }
    .wr-monthcal-head {
      font-family: 'Cinzel', serif; font-size: 15px; font-weight: 700;
      letter-spacing: .12em; color: var(--parchment); text-align: center;
      margin-bottom: 10px;
      text-shadow: 0 1px 4px rgba(0,0,0,.9);
    }
    .wr-monthcal-grid {
      display: grid; grid-template-columns: repeat(7, 1fr);
      row-gap: 8px; text-align: center;
    }
    .wr-monthcal-cell {
      position: relative; height: 26px;
      display: flex; align-items: center; justify-content: center;
    }
    .wr-monthcal-cell.in-range::before {
      content: ""; position: absolute; top: 0; left: 0; right: 0; height: 26px;
      background: rgba(201,162,39,.4);
      box-shadow: 0 0 0 1px rgba(201,162,39,.2) inset;
      z-index: 0;
    }
    .wr-monthcal-cell.range-start::before { left: 50%; border-radius: 13px 0 0 13px; }
    .wr-monthcal-cell.range-end::before { right: 50%; border-radius: 0 13px 13px 0; }
    .wr-monthcal-cell.range-start.range-end::before { left: 50%; right: 50%; }
    .wr-monthcal-labels {
      margin-bottom: 4px; font-family: 'Cinzel', serif; font-size: 11px;
      font-weight: 700; letter-spacing: .06em; color: #D8CDB8;
      text-shadow: 0 1px 3px rgba(0,0,0,.9);
    }
    .wr-monthcal-day {
      position: relative; z-index: 1;
      font-family: 'Cormorant Garamond', serif; font-size: 15px;
      color: var(--parchment); opacity: .92; line-height: 26px;
      width: 26px; height: 26px; text-align: center; border-radius: 50%;
      text-shadow: 0 1px 3px rgba(0,0,0,.95);
    }
    .wr-monthcal-day.is-today {
      border: 1px solid var(--gold); opacity: 1;
      background: #14100E;
    }
    .wr-monthcal-day.is-bible-study {
      background: #0D3B3E; color: var(--parchment); font-weight: 700; opacity: 1;
      text-shadow: none;
    }
    .wr-monthcal-day.is-meeting {
      background: var(--gold); color: #2A1B0A; font-weight: 700; opacity: 1;
      text-shadow: none;
    }
    .wr-monthcal-day.is-meeting.is-today { border: 1px solid var(--parchment); }
    .wr-monthcal-day.is-meeting.is-bible-study {
      background: #0D3B3E; color: var(--parchment);
      box-shadow: 0 0 0 2px var(--gold);
    }
    .wr-monthcal-legend {
      display: flex; align-items: center; gap: 6px; justify-content: center;
      margin-top: 10px; font-size: 12px; color: var(--muted);
      text-shadow: 0 1px 3px rgba(0,0,0,.9);
    }
    .wr-legend-dot {
      width: 10px; height: 10px; border-radius: 50%; flex: none;
    }
    .wr-legend-dot-bible { background: #0D3B3E; }


    .wr-meeting-headline {
      font-family: 'Cinzel', serif; font-size: 15px; letter-spacing: .02em;
      color: var(--parchment); margin-bottom: 12px;
    }
    .wr-meeting-headline-empty { margin-bottom: 12px; }

    .wr-countdown { margin-top: 14px; }
    .wr-countdown-label {
      margin-top: 6px; font-size: 13px; color: var(--muted);
      font-family: 'Cinzel', serif; letter-spacing: .08em; text-transform: uppercase;
    }

    .wr-meeting-edit .wr-label:first-child { margin-top: 0; }

    .wr-pin {
      display: flex; align-items: center; gap: 6px; margin-top: 14px;
      color: var(--gold); font-size: 15px; font-style: italic;
    }
    .wr-pin-icon { width: 16px; height: 16px; flex: none; color: var(--gold); }

    /* stars */
    .wr-stars { display: flex; gap: 4px; }
    .wr-star {
      background: none; border: none; cursor: pointer; padding: 0 2px;
      font-size: 26px; color: rgba(154,138,166,.45); line-height: 1;
    }
    .wr-star.is-on { color: var(--gold); }
    .wr-star:disabled { cursor: default; }
    .wr-stars-sm .wr-star { font-size: 15px; padding: 0 1px; }

    /* wheel */
    .wr-wheel-wrap { position: relative; width: 236px; height: 236px; margin-top: 8px; }
    .wr-wheel {
      width: 100%; height: 100%; border-radius: 50%; position: relative;
      border: 4px solid var(--gold);
      box-shadow: 0 0 0 6px rgba(201,162,39,.14), 0 10px 30px rgba(0,0,0,.5);
      transition: transform 4s cubic-bezier(.16,.84,.28,1);
      overflow: hidden;
    }
    .wr-wheel-label {
      position: absolute; left: 50%; top: 50%;
      margin-left: -30px; margin-top: -7px; width: 60px;
      font-family: 'Cinzel', serif; font-size: 9.5px; letter-spacing: .04em;
      color: var(--parchment); text-align: center;
      text-transform: uppercase; white-space: nowrap; pointer-events: none;
      text-shadow: 0 1px 2px rgba(0,0,0,.7);
    }
    .wr-needle {
      position: absolute; top: -12px; left: 50%; margin-left: -9px; z-index: 2;
      width: 0; height: 0; border-left: 9px solid transparent;
      border-right: 9px solid transparent; border-top: 20px solid var(--gold);
      filter: drop-shadow(0 2px 3px rgba(0,0,0,.6));
    }
    .wr-result {
      font-family: 'Cinzel', serif; font-size: 15px; letter-spacing: .1em;
      color: var(--gold); text-transform: uppercase;
    }

    /* members */
    .wr-members { list-style: none; padding: 0; margin: 0; }
    .wr-member { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0;
      border-bottom: 1px solid rgba(201,162,39,.1); }
    .wr-member:last-child { border-bottom: none; }
    .wr-avatar {
      width: 40px; height: 40px; flex: none; border-radius: 50%;
      display: flex; align-items: center; justify-content: center;
      font-family: 'Cinzel', serif; font-size: 16px; color: var(--parchment);
      border: 1px solid rgba(201,162,39,.4);
      padding: 0; -webkit-tap-highlight-color: transparent;
    }
    .wr-avatar:disabled { opacity: 1; }
    .wr-member-info { flex: 1; min-width: 0; }
    .wr-member-name { font-size: 18px; }
    .wr-swatch-row { display: flex; gap: 7px; margin-top: 8px; flex-wrap: wrap; }
    .wr-swatch {
      width: 22px; height: 22px; border-radius: 50%; padding: 0;
      border: 2px solid transparent; cursor: pointer;
    }
    .wr-swatch.is-on { border-color: var(--parchment); }
    .wr-member-leave {
      background: none; border: none; cursor: pointer; padding: 0;
      color: var(--muted); font-size: 12px; text-decoration: underline;
      margin-top: 8px;
    }
    .wr-member-leave:hover { color: #E58A8A; }
    .wr-member-confirm { margin-top: 8px; }

    .wr-notif-toggle { margin-bottom: 16px; }
    .wr-notif-hint { margin: 0 0 16px; font-size: 13px; }
    .wr-reading-plan-hint { margin: 0 0 12px; font-size: 13px; }
    .wr-reading-plan-list { list-style: none; padding: 0; margin: 0; }
    .wr-reading-plan-row {
      padding: 8px 0; border-bottom: 1px solid rgba(201,162,39,.12);
    }
    .wr-reading-plan-row:last-child { border-bottom: none; }
    .wr-reading-plan-date {
      font-family: 'Cinzel', serif; font-size: 11px; letter-spacing: .06em;
      text-transform: uppercase; color: var(--gold); margin-bottom: 4px;
    }
    .wr-reading-plan-value {
      width: 100%; text-align: left; background: none; border: none;
      cursor: pointer; padding: 0; color: var(--parchment); font-size: 16px;
      font-family: 'Cormorant Garamond', serif;
    }
    .wr-reading-plan-edit .wr-input { margin-bottom: 8px; }

    .wr-rank { list-style: none; padding: 0; margin: 0; counter-reset: r; }
    .wr-rank-row {
      width: 100%; display: flex; justify-content: space-between; gap: 10px;
      align-items: baseline; background: none; border: none; cursor: pointer;
      padding: 9px 0; color: inherit; text-align: left;
      border-bottom: 1px solid rgba(201,162,39,.1);
      font-family: 'Cormorant Garamond', serif; font-size: 17px;
    }
    .wr-rank-score { color: var(--gold); font-size: 15px; white-space: nowrap; }

    /* detail */
    .wr-detail-head { display: flex; gap: 16px; align-items: flex-start; }
    .wr-edit-details-btn { margin-top: 10px; }
    .wr-detail-edit .wr-label:first-child { margin-top: 0; }
    .wr-detail-title { font-family: 'Cinzel', serif; font-size: 19px; margin: 0 0 4px; line-height: 1.25; }
    .wr-detail-author { margin: 0 0 4px; font-style: italic; color: var(--muted); }
    .wr-block { margin-top: 20px; }
    .wr-range { width: 100%; accent-color: var(--gold); }
    .wr-other { padding: 10px 0; border-bottom: 1px solid rgba(201,162,39,.1); }
    .wr-other-head { display: flex; gap: 10px; align-items: center; }
    .wr-other-name { color: var(--gold); font-family: 'Cinzel', serif; font-size: 12px; letter-spacing: .1em; }
    .wr-other-text { margin: 5px 0 0; line-height: 1.4; }

    /* sheets */
    .wr-sheet-bg {
      position: fixed; inset: 0; background: rgba(10,5,14,.72);
      display: flex; align-items: flex-end; justify-content: center; z-index: 40;
      backdrop-filter: blur(3px);
    }
    .wr-sheet {
      width: 100%; max-width: 480px; max-height: 90vh; overflow-y: auto;
      background: linear-gradient(180deg, #2E1F38, #1B1020);
      border-top: 2px solid var(--gold);
      border-radius: 10px 10px 0 0; padding: 12px 20px 28px;
      animation: wr-up .28s ease;
    }
    @keyframes wr-up { from { transform: translateY(24px); opacity: .4; } to { transform: none; opacity: 1; } }
    .wr-sheet-grab {
      width: 42px; height: 4px; border-radius: 99px; background: rgba(201,162,39,.4);
      margin: 2px auto 14px;
    }
    .wr-sheet-title {
      font-family: 'Cinzel', serif; font-size: 18px; letter-spacing: .14em;
      text-transform: uppercase; color: var(--gold); margin: 0 0 4px; text-align: center;
    }
    .wr-genre-row { display: flex; gap: 8px; flex-wrap: wrap; }

    .wr-discuss-compose { }
    .wr-discuss-hint { margin: 6px 2px 0; font-size: 13px; }

    .wr-home-discuss-list { list-style: none; padding: 0; margin: 0 0 12px; }
    .wr-home-discuss-item {
      border-left: 3px solid var(--gold);
      background: rgba(0,0,0,.2);
      border-radius: 4px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }
    .wr-home-discuss-item:last-child { margin-bottom: 0; }
    .wr-home-discuss-open {
      width: 100%; background: none; border: none; cursor: pointer;
      text-align: left; padding: 0; color: inherit;
    }
    .wr-home-discuss-top {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; margin-bottom: 6px;
    }
    .wr-home-discuss-text {
      margin: 0 0 4px; font-size: 16px; line-height: 1.35; color: var(--parchment);
    }
    .wr-home-comments {
      list-style: none; padding: 0; margin: 8px 0 0;
      border-left: 1px solid rgba(201,162,39,.18);
      padding-left: 10px;
    }
    .wr-home-more-comments {
      display: block; background: none; border: none; cursor: pointer;
      color: var(--gold); font-size: 12.5px; margin-top: 4px; padding: 0;
      text-decoration: underline;
    }
    .wr-select {
      appearance: none; -webkit-appearance: none;
      background-image: none;
    }
    .wr-discuss-list { list-style: none; padding: 0; margin: 0; }
    .wr-discuss-item {
      background: rgba(10,7,6,.5);
      border-left: 3px solid var(--gold);
      border-radius: 4px;
      padding: 14px 14px 12px;
      margin-bottom: 14px;
    }
    .wr-discuss-head {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; margin-bottom: 8px;
    }
    .wr-discuss-book-chip {
      display: inline-block; max-width: 70%;
      padding: 3px 10px; border-radius: 999px;
      font-family: 'Cinzel', serif; font-size: 10px; letter-spacing: .08em;
      text-transform: uppercase; color: var(--parchment);
      border: none; cursor: pointer; text-align: left;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .wr-discuss-general {
      background: rgba(201,162,39,.18); color: var(--gold);
      cursor: default;
    }
    .wr-discuss-text {
      margin: 0 0 8px; font-size: 17px; line-height: 1.4; color: var(--parchment);
    }
    .wr-discuss-meta {
      display: flex; align-items: center; justify-content: space-between;
      margin-bottom: 8px;
    }
    .wr-discuss-remove {
      background: none; border: none; cursor: pointer;
      color: var(--muted); font-size: 12px; text-decoration: underline;
    }
    .wr-discuss-remove:hover { color: #E58A8A; }
    .wr-discuss-replies {
      list-style: none; padding: 0; margin: 0 0 10px;
      border-left: 1px solid rgba(201,162,39,.18);
      padding-left: 10px;
    }
    .wr-discuss-reply {
      font-size: 15px; line-height: 1.4; margin-bottom: 6px; color: var(--parchment);
    }
    .wr-reply-who {
      font-family: 'Cinzel', serif; font-size: 11px; letter-spacing: .06em;
      color: var(--gold); margin-right: 6px;
    }
    .wr-discuss-reply-form { margin-top: 4px; }
    .wr-discuss-reply-form .wr-input { margin-bottom: 0; }
    .wr-search-status { margin: 10px 2px 0; }
    .wr-add-panel { margin-top: 18px; }
    .wr-search-row { display: flex; gap: 8px; align-items: stretch; }
    .wr-search-row .wr-input { flex: 1; }
    .wr-search-btn { margin-top: 0; flex: none; align-self: stretch; height: auto; }
    .wr-search-results {
      list-style: none; padding: 0; margin: 10px 0 4px;
      max-height: 260px; overflow-y: auto;
      border: 1px solid rgba(201,162,39,.2); border-radius: 4px;
    }
    .wr-search-result {
      width: 100%; display: flex; flex-direction: column; gap: 2px;
      padding: 10px 12px; background: none; cursor: pointer; text-align: left;
      border: none; border-bottom: 1px solid rgba(201,162,39,.12);
      color: var(--parchment); font-family: 'Cormorant Garamond', serif;
    }
    .wr-search-result:last-child { border-bottom: none; }
    .wr-search-result:hover { background: rgba(201,162,39,.08); }
    .wr-search-result:disabled { cursor: default; opacity: .55; }
    .wr-search-result:disabled:hover { background: none; }
    .wr-search-result-title { font-size: 17px; line-height: 1.25; }
    .wr-search-again { margin-bottom: 4px; }
    .wr-genre {
      padding: 8px 12px; cursor: pointer; border-radius: 999px;
      font-family: 'Cinzel', serif; font-size: 10px; letter-spacing: .1em;
      text-transform: uppercase; background: transparent; color: var(--muted);
      border: 1px solid rgba(201,162,39,.3);
    }
    .wr-genre.is-on { background: var(--oxblood); color: var(--parchment); border-color: var(--gold); }

    /* tabs */
    .wr-tabs {
      position: fixed; bottom: 0; left: 0; right: 0; z-index: 30;
      max-width: 480px; margin: 0 auto; display: flex;
      background: rgba(20,11,25,.96); border-top: 1px solid rgba(201,162,39,.28);
      backdrop-filter: blur(8px);
    }
    .wr-tab {
      flex: 1; padding: 15px 2px 18px; background: none; border: none; cursor: pointer;
      font-family: 'Cinzel', serif; font-size: 9.5px; letter-spacing: .09em;
      text-transform: uppercase; color: var(--muted);
      border-top: 2px solid transparent;
    }
    .wr-tab.is-on { color: var(--gold); border-top-color: var(--gold); }

    /* fab */
    .wr-fab {
      position: fixed; right: 18px; bottom: 78px; z-index: 31;
      width: 52px; height: 52px; border-radius: 50%; cursor: pointer;
      background: var(--gold); color: #2A1B0A; border: none;
      font-size: 28px; line-height: 1; font-family: Georgia, serif;
      box-shadow: 0 6px 18px rgba(0,0,0,.5);
    }

    /* misc */
    .wr-muted { color: var(--muted); font-size: 14px; }
    .wr-empty { text-align: center; padding: 20px 8px; color: var(--muted); line-height: 1.45; }
    .wr-empty-line { color: var(--muted); margin: 0; }
    .wr-toast {
      position: fixed; bottom: 92px; left: 50%; transform: translateX(-50%);
      background: var(--oxblood); color: var(--parchment); z-index: 50;
      padding: 10px 18px; border-radius: 3px; border: 1px solid var(--gold);
      font-size: 15px; white-space: nowrap;
    }

    /* ---- the entrance ---- */
    .bb-scene {
      position: relative; min-height: 100vh; width: 100%;
      overflow: hidden; background: #0B0908;
    }
    .bb-art { position: absolute; inset: 0; overflow: hidden; background: #0B0908; }
    .bb-photo {
      position: absolute; inset: 0; width: 100%; height: 100%;
      object-fit: cover; object-position: 50% 38%;
      transform-origin: 50% 44%;
      filter: brightness(.86) saturate(1.05) blur(2px);
      transition: transform 2.2s cubic-bezier(.5,0,.62,1), filter 2.2s ease;
    }
    .bb-scene.is-entering .bb-photo {
      transform: scale(2.2);
      filter: brightness(1.15) saturate(1.1) blur(1px);
    }
    .bb-scrim {
      position: absolute; inset: 0; pointer-events: none;
      background:
        linear-gradient(180deg, rgba(8,6,5,.55) 0%, rgba(8,6,5,.15) 30%, rgba(8,6,5,.2) 62%, rgba(6,4,3,.82) 100%);
      transition: opacity 1.6s ease;
    }
    .bb-scene.is-entering .bb-scrim { opacity: .4; }

    .bb-ui {
      position: relative; z-index: 2; min-height: 100vh;
      display: flex; flex-direction: column; justify-content: space-between;
      padding: 40px 24px 44px; text-align: center;
    }
    .bb-titlewrap { text-shadow: 0 2px 14px rgba(0,0,0,.9); }
    .bb-carved {
      font-family: 'Cinzel', serif; font-size: 25px; letter-spacing: .1em;
      text-transform: uppercase; color: #E4C46B; margin: 0;
      display: flex; align-items: center; justify-content: center; gap: 9px;
      line-height: 1;
      text-shadow: 0 1px 0 rgba(255,238,190,.3), 0 2px 10px rgba(0,0,0,.95);
    }
    .bb-amp { font-size: 19px; color: rgba(228,196,107,.65); }
    .bb-tagline {
      font-style: italic; color: #C8BBA6; margin: 9px 0 0; font-size: 16px;
      letter-spacing: .05em; text-shadow: 0 2px 8px rgba(0,0,0,.95);
    }

    .bb-entry {
      width: 100%; max-width: 306px; margin: 0 auto;
      background: rgba(12,8,10,.72);
      border: 1px solid rgba(201,162,39,.3);
      border-radius: 4px; padding: 16px 18px 20px;
      backdrop-filter: blur(6px);
      box-shadow: 0 14px 40px rgba(0,0,0,.6);
    }
    .bb-entry .wr-label { margin-top: 0; }
    .bb-label { text-align: center; }
    .bb-entering {
      font-family: 'Cinzel', serif; font-size: 12.5px; letter-spacing: .2em;
      text-transform: uppercase; color: #F0D89A; margin: 0 0 22px;
      text-shadow: 0 2px 12px rgba(0,0,0,.9);
      animation: bb-fade 1.4s ease;
    }
    @keyframes bb-fade { from { opacity: 0; } to { opacity: 1; } }

    button:focus-visible, input:focus-visible, textarea:focus-visible {
      outline: 2px solid var(--gold); outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      .wr-wheel { transition-duration: .8s; }
      .wr-sheet { animation: none; }
      .bb-photo { transition: none; }
      .bb-scrim { transition: none; }
    }
    `}</style>
  );
}
