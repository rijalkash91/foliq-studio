import { useEffect, useState } from "react";
import { ArrowRight, FolderOpen, Plus, X } from "lucide-react";
import { forgetRecent, recentProjects } from "./project.ts";
import type { RecentProject } from "./project.ts";

const shownAtLaunch = "foliq-projects-at-launch";
export const showsAtLaunch = () => localStorage.getItem(shownAtLaunch) !== "no";
const label = (name: string) => name.replace(/\.(foliq|json)$/i, "");

/** Desktop only: go on with the open project, or choose another. */
export function Projects({
  project,
  status,
  busy,
  onContinue,
  onNew,
  onOpen,
  onOpenRecent,
}: {
  project: { id: string; name: string };
  status: string;
  busy: boolean;
  onContinue: () => void;
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (recent: RecentProject) => void;
}) {
  const [recent, setRecent] = useState<RecentProject[] | null>(null);
  const [atLaunch, setAtLaunch] = useState(showsAtLaunch);
  const { id } = project;
  // Read again after an attempt to open, and when a drive may be back.
  useEffect(() => {
    if (busy) return;
    let active = true;
    const load = () =>
      recentProjects(id)
        .catch(() => [])
        .then((list) => {
          if (active) setRecent(list);
        });
    void load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [id, busy]);
  return (
    <>
      <button className="project-continue" disabled={busy} onClick={onContinue}>
        <span>
          <strong>Continue with “{project.name}”</strong>
          <small>{status}</small>
        </span>
        <ArrowRight size={17} />
      </button>
      <div className="project-start">
        <button className="button" disabled={busy} onClick={onNew}>
          <Plus size={16} /> New project
        </button>
        <button className="button" disabled={busy} onClick={onOpen}>
          <FolderOpen size={16} /> Open project…
        </button>
      </div>
      <h3 className="recent-heading">Recent projects</h3>
      {!recent?.length ? (
        <p className="recent-empty">
          {recent
            ? "Projects you save or open are listed here."
            : "Looking for your projects…"}
        </p>
      ) : (
        <ul className="recent-list">
          {recent.map((item) => (
            <li key={item.id}>
              <button
                className="recent-open"
                disabled={busy || (item.missing && !item.current)}
                onClick={() =>
                  item.current ? onContinue() : onOpenRecent(item)
                }
              >
                <strong>{label(item.name)}</strong>
                <small>
                  {item.current && <b>Open now · </b>}
                  {item.missing
                    ? `Not found in “${item.folder}”. It was moved or deleted, or its drive is disconnected.`
                    : [
                        item.folder,
                        item.modified &&
                          new Date(item.modified).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </small>
              </button>
              {!item.current && (
                <button
                  className="icon-button"
                  aria-label={`Remove ${label(item.name)} from this list`}
                  title="Remove from this list. The file is not deleted."
                  disabled={busy}
                  onClick={() => {
                    setRecent(recent.filter((other) => other !== item));
                    void forgetRecent(item.id).catch(() => {});
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <label className="at-launch">
        <input
          type="checkbox"
          checked={atLaunch}
          onChange={(e) => {
            setAtLaunch(e.target.checked);
            localStorage.setItem(
              shownAtLaunch,
              e.target.checked ? "yes" : "no",
            );
          }}
        />
        Show this screen when Foliq opens
      </label>
    </>
  );
}
