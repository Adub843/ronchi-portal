// A printable label with a QR code. Scanning it with a phone camera opens that record in the portal
// (after sign-in), so no scanner has to be bought. The code is drawn here in the browser: nothing is
// sent to an outside service.
import qrcode from "qrcode-generator";
import { t } from "../i18n";

/** The QR code for `text` as an SVG path over a square grid of `size` cells (quiet zone included). */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), pad = 2;
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + pad} ${y + pad}h1v1h-1z`;
  return { size: n + pad * 2, d };
}

export function QrLabel({ path, title, lines, onClose }: { path: string; title: string; lines: (string | null | undefined | false)[]; onClose: () => void }) {
  const url = `${location.origin}${path}`;
  const { size, d } = qrPath(url);
  return (
    <div className="printdoc">
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <button className="btn primary" onClick={() => window.print()}>{t("Print or save as PDF")}</button>
        <button className="btn" onClick={onClose}>{t("Close")}</button>
        <span className="muted">{t("Scan it with a phone camera to open this record. It asks for sign-in first.")}</span>
      </div>
      <div className="paper qr-label">
        <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t("QR code")} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path d={d} fill="#000" /></svg>
        <div>
          <div className="qr-title">{title}</div>
          {lines.filter(Boolean).map((l, i) => <div key={i} className="qr-line">{l}</div>)}
          <div className="qr-foot">Ronchi America</div>
        </div>
      </div>
    </div>
  );
}
