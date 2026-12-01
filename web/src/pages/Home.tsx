import { api, can, type Me } from "../api";
import { NOTICES_EVENT, noticeText, type Notice, type Unread } from "../components/Alerts";
import { useEffect, useState } from "react";
import { fmtTime } from "../api";
import { navigate } from "../router";
import { Link, PageHead, useLoad } from "../components/ui";
import { t } from "../i18n";
import { QuickLinks } from "../components/QuickLinks";
import { useRoleNames } from "../roles";

export function Home({ me, unread }: { me: Me; unread: Unread }) {
  const boards = useLoad(() => (can(me, "boards.use") ? api("/boards") : Promise.resolve({ boards: [] })));
  const orders = useLoad(() => (can(me, "orders.view") ? api("/change-parts") : Promise.resolve(null)));
  const sales = useLoad(() => (can(me, "cpsales.view") ? api("/change-parts/sales") : Promise.resolve(null)));
  const sees = ["jobs.view", "partsorders.view", "machinesales.view", "shipping.view", "inventory.view"].some((p) => can(me, p));
  const counts = useLoad<{ counts: Record<string, number> }>(() => (sees ? api("/home/counts") : Promise.resolve({ counts: {} })));
  const num = (k: string) => counts.data?.counts[k] ?? "–";
  const notices = useLoad<{ notices: Notice[]; unread: number }>(() => api("/notices"));
  useEffect(() => {
    const again = () => notices.reload();
    window.addEventListener(NOTICES_EVENT, again);
    return () => window.removeEventListener(NOTICES_EVENT, again);
  }, []);
  const readNotice = async (n?: Notice) => {
    await api("/notices/read", { body: n ? { id: n.id } : {} }).catch(() => {});
    if (n) navigate(n.link); else notices.reload();
  };
  const hour = new Date().getHours();
  useRoleNames();
  const greet = hour < 12 ? t("Good morning") : hour < 18 ? t("Good afternoon") : t("Good evening");

  return (
    <>
      <PageHead title={`${greet}, ${me.name.split(" ")[0]}`} sub={t("Ronchi America control hub")} tip="home.head" />
      <FindAnything />
      <QuickLinks me={me} />
      {!!notices.data?.notices.length && (
        <section className="panel stack" aria-labelledby="fy-h">
          <div className="row">
            <h2 id="fy-h" style={{ margin: 0 }}>{t("For you")}</h2>
            {notices.data.unread > 0 && <span className="pill p-acc">{t("{n} new", { n: notices.data.unread })}</span>}
            <span className="spacer" />
            {notices.data.unread > 0 && <button className="btn small" onClick={() => readNotice()}>{t("Mark all read")}</button>}
          </div>
          <ul className="history">
            {notices.data.notices.map((n) => (
              <li key={n.id} style={{ fontWeight: n.read ? 400 : 600 }}>
                <button type="button" className="linklike" onClick={() => readNotice(n)}>{noticeText(n)}</button> <span className="muted" style={{ fontWeight: 400 }}>· {fmtTime(n.at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="tiles">
        {can(me, "boards.use") && (
          <Link to="/chats" className="panel tile">
            <h2>{t("Chats")}</h2>
            <span className="stat"><span className="n">{unread.chats}</span><span className="l">{t("Unread")}</span></span>
            <span className="muted">{t("Private messages with anyone on staff, with photos and files.")}</span>
          </Link>
        )}
        {can(me, "boards.use") && (
          <Link to="/boards" className="panel tile">
            <h2>{t("Message boards")}</h2>
            <span className="stat"><span className="n">{boards.data?.boards.length ?? "–"}</span><span className="l">{t("Boards")}</span></span>
            <span className="muted">
              {boards.data?.boards[0] ? t("Latest: {name}", { name: boards.data.boards[0].name }) : t("Start a board for a team, machine or order")}
            </span>
          </Link>
        )}
        {can(me, "kb.view") && (
          <Link to="/kb" className="panel tile">
            <h2>{t("Knowledge base")}</h2>
            <span className="muted">{t("One Point Lessons, how-tos, known issues and quick notes. Search by the problem or the machine.")}</span>
          </Link>
        )}
        {can(me, "machines.view") && (
          <Link to="/machines" className="panel tile">
            <h2>{t("Machines")}</h2>
            <span className="muted">{t("Find any machine by number, model or customer.")}</span>
          </Link>
        )}
        {(can(me, "orders.view") || can(me, "cpsales.view")) && (
          <Link to={can(me, "orders.view") ? "/change-parts" : "/change-parts/sales"} className="panel tile">
            <h2>{t("Change parts")}</h2>
            {can(me, "cpsales.view") && <span className="stat"><span className="n">{sales.data ? sales.data.sales.filter((o: any) => o.open).length : "–"}</span><span className="l">{t("Open sales")}</span></span>}
            {can(me, "orders.view") && <span className="stat"><span className="n">{orders.data ? orders.data.orders.filter((o: any) => o.open && o.status !== "Folder only").length : "–"}</span><span className="l">{t("Open jobs")}</span></span>}
            <span className="muted">{t("Every change-part job, from the first request to shipped.")}</span>
          </Link>
        )}
        {can(me, "jobs.view") && (
          <Link to="/jobs" className="panel tile">
            <h2>{t("Jobs")}</h2>
            <span className="stat"><span className="n">{num("jobs")}</span><span className="l">{t("Upcoming")}</span></span>
            <span className="stat"><span className="n">{num("myJobs")}</span><span className="l">{t("Mine")}</span></span>
            <span className="muted">{t("Field service jobs: who goes where, and when.")}</span>
          </Link>
        )}
        {can(me, "partsorders.view") && (
          <Link to="/parts-orders" className="panel tile">
            <h2>{t("Parts orders")}</h2>
            <span className="stat"><span className="n">{num("partsOrders")}</span><span className="l">{t("Open")}</span></span>
            <span className="muted">{t("Spare parts orders from the first inquiry to the invoice.")}</span>
          </Link>
        )}
        {can(me, "machinesales.view") && (
          <Link to="/machine-sales" className="panel tile">
            <h2>{t("Machine sales")}</h2>
            <span className="stat"><span className="n">{num("machineDeals")}</span><span className="l">{t("Open deals")}</span></span>
            <span className="muted">{t("Every machine deal, from lead to paid.")}</span>
          </Link>
        )}
        {can(me, "shipping.view") && (
          <Link to="/shipping" className="panel tile">
            <h2>{t("Shipping and receiving")}</h2>
            <span className="stat"><span className="n">{num("shipOut")}</span><span className="l">{t("Going out")}</span></span>
            <span className="stat"><span className="n">{num("shipIn")}</span><span className="l">{t("Coming in")}</span></span>
            <span className="muted">{t("What is being packed, on the way and expected.")}</span>
          </Link>
        )}
        {can(me, "inventory.view") && (
          <Link to="/inventory" className="panel tile">
            <h2>{t("Inventory")}</h2>
            <span className="stat"><span className="n">{num("stockParts")}</span><span className="l">{t("Parts")}</span></span>
            <span className="stat"><span className="n">{num("stockLow")}</span><span className="l">{t("At or below reorder point")}</span></span>
            <span className="muted">{t("What is on the shelves and what is running low.")}</span>
          </Link>
        )}
        <Link to="/learn" className="panel tile">
          <h2>{t("Portal training")}</h2>
          <span className="muted">{t("Step-by-step guides for everything your access allows, by job and by page.")}</span>
        </Link>
      </div>
    </>
  );
}

const KIND: Record<string, string> = { machine: "Machine", job: "Job", parts_order: "Parts order", change_part: "Change parts", machine_deal: "Machine sale", shipment: "Shipment", stock: "Stock part", article: "Article" };

/** One box that finds a machine, customer, order, job, shipment, part or article. */
function FindAnything() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ kind: string; label: string; sub: string | null; to: string }[] | null>(null);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setHits(null); return; }
    let stale = false;
    // Wait for a pause in the typing, so one search goes out, not one per letter.
    const timer = window.setTimeout(() => {
      api(`/search?q=${encodeURIComponent(text)}`).then((r) => { if (!stale) setHits(r.hits); }).catch(() => { if (!stale) setHits([]); });
    }, 350);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [q]);
  return (
    <div className="find-any">
      <input className="panel" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Find a machine, customer, order, job, shipment, part or article")} aria-label={t("Search the whole portal")} />
      {hits && (
        <div className="panel find-hits" role="list" aria-live="polite">
          {!hits.length && <span className="muted">{t("Nothing found for that.")}</span>}
          {hits.map((h) => (
            <Link key={h.to} to={h.to} className="find-hit">
              <span className="pill p-info">{t(KIND[h.kind] ?? h.kind)}</span>
              <b className="mono">{h.label}</b>
              {h.sub && <span className="muted">{h.sub}</span>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
