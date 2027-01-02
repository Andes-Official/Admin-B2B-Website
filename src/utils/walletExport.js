/* ---------------- helpers ---------------- */

const cellCsv = (v) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadCsvFile(filename, rows) {
  const text = String.fromCharCode(0xfeff) + rows.map((r) => r.map(cellCsv).join(",")).join("\r\n");
  triggerBlobDownload(new Blob([text], { type: "text/csv;charset=utf-8" }), filename);
}

/* ---------------- Pure-JS multi-sheet .xlsx builder (via JSZip) ---------------- */

const xmlEsc = (v) => String(v ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&apos;")
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");

function colLetter(n) {
  let s = "";
  let idx = n;
  while (idx >= 0) {
    s = String.fromCharCode((idx % 26) + 65) + s;
    idx = Math.floor(idx / 26) - 1;
  }
  return s;
}

function buildSheetXml(rows) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
  ];
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    const rowNum = r + 1;
    lines.push(`<row r="${rowNum}">`);
    for (let c = 0; c < row.length; c += 1) {
      const val = row[c];
      if (val === null || val === undefined || val === "") continue;
      const ref = `${colLetter(c)}${rowNum}`;
      if (typeof val === "number" && Number.isFinite(val)) {
        lines.push(`<c r="${ref}"><v>${val}</v></c>`);
      } else {
        let s = String(val);
        if (r > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        lines.push(`<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(s)}</t></is></c>`);
      }
    }
    lines.push("</row>");
  }
  lines.push("</sheetData></worksheet>");
  return lines.join("");
}

/**
 * Generates a real multi-sheet .xlsx workbook using JSZip (zero external Excel lib needed).
 * sheets: [{ name: "Summary", rows: [[...], ...] }, ...]
 */
export async function downloadExcelFile(filename, sheets) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const safeSheets = sheets.map((s, idx) => ({
    name: String(s.name || `Sheet${idx + 1}`).replace(/[\\/*?:[\]]/g, " ").slice(0, 31),
    rows: s.rows || [],
  }));

  const sheetOverrides = safeSheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + sheetOverrides
    + `</Types>`,
  );

  zip.folder("_rels").file(
    ".rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`,
  );

  const wbSheets = safeSheets
    .map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  const wbRels = safeSheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("");

  const xl = zip.folder("xl");
  xl.file(
    "workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets>${wbSheets}</sheets></workbook>`,
  );
  xl.folder("_rels").file(
    "workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`,
  );

  const wsFolder = xl.folder("worksheets");
  safeSheets.forEach((s, i) => {
    wsFolder.file(`sheet${i + 1}.xml`, buildSheetXml(s.rows));
  });

  const blob = await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    compression: "DEFLATE",
  });
  triggerBlobDownload(blob, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}

/* ---------------- PDF generator with multi-part splitting ---------------- */

const pdfText = (v) => String(v ?? "").replace(/₹/g, "Rs. ");

function buildSinglePdf({ jsPDF, autoTable, title, subtitle, summaryLines, head, body, partLabel, footerLabel = "Andes Wallet Audit Report" }) {
  const landscape = head.length >= 7;
  const doc = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header band
  doc.setFillColor(17, 45, 37);
  doc.rect(0, 0, pageWidth, 56, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(pdfText(title), 28, 26);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(190, 220, 208);
  doc.text(pdfText(`${subtitle}${partLabel ? `  |  ${partLabel}` : ""}`), 28, 42);

  let startY = 72;
  if (summaryLines?.length) {
    doc.setTextColor(30, 41, 59);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(pdfText(summaryLines.join("   |   ")), 28, startY);
    startY += 14;
  }

  autoTable(doc, {
    startY,
    head: [head.map(pdfText)],
    body: body.map((row) => row.map(pdfText)),
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: head.length >= 10 ? 6.5 : 7.5,
      cellPadding: 3.5,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [22, 101, 78],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [246, 249, 247],
    },
    margin: { left: 24, right: 24, bottom: 28 },
    didDrawPage: (data) => {
      const pageNum = doc.internal.getNumberOfPages();
      doc.setFontSize(7.5);
      doc.setTextColor(120, 130, 140);
      doc.text(
        `${pdfText(footerLabel)}${partLabel ? ` (${partLabel})` : ""}  —  Page ${data.pageNumber} of ${pageNum}`,
        24,
        doc.internal.pageSize.getHeight() - 12,
      );
    },
  });

  return doc;
}

/**
 * Exports rows as one PDF, or splits into multiple PDFs when rows > maxRowsPerPdf.
 * If > 3 PDF parts are produced, bundles them into a single .zip so the browser doesn't block downloads.
 */
export async function downloadPdfReport({
  baseName,
  title,
  subtitle,
  summaryLines,
  head,
  body,
  splitPdf = true,
  maxRowsPerPdf = 200,
  onPartProgress,
  footerLabel = "Andes Wallet Audit Report",
}) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const chunkSize = splitPdf && maxRowsPerPdf > 0 ? maxRowsPerPdf : Math.max(body.length, 1);
  const totalParts = Math.max(1, Math.ceil(body.length / chunkSize));

  if (totalParts === 1) {
    const doc = buildSinglePdf({ jsPDF, autoTable, title, subtitle, summaryLines, head, body, partLabel: "", footerLabel });
    doc.save(`${baseName}.pdf`);
    return { parts: 1, zipped: false };
  }

  if (totalParts > 3) {
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (let p = 0; p < totalParts; p += 1) {
      const slice = body.slice(p * chunkSize, (p + 1) * chunkSize);
      onPartProgress?.(p + 1, totalParts);
      // Yield to browser paint loop so UI stays responsive
      await new Promise((r) => setTimeout(r, 20));
      const doc = buildSinglePdf({
        jsPDF,
        autoTable,
        title,
        subtitle,
        summaryLines,
        head,
        body: slice,
        partLabel: `Part ${p + 1} of ${totalParts} (rows ${p * chunkSize + 1}–${p * chunkSize + slice.length})`,
        footerLabel,
      });
      zip.file(`${baseName}_part${p + 1}_of_${totalParts}.pdf`, doc.output("arraybuffer"));
    }
    const zipBlob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    triggerBlobDownload(zipBlob, `${baseName}_${totalParts}_pdfs.zip`);
    return { parts: totalParts, zipped: true };
  }

  for (let p = 0; p < totalParts; p += 1) {
    const slice = body.slice(p * chunkSize, (p + 1) * chunkSize);
    onPartProgress?.(p + 1, totalParts);
    await new Promise((r) => setTimeout(r, 120));
    const doc = buildSinglePdf({
      jsPDF,
      autoTable,
      title,
      subtitle,
      summaryLines,
      head,
      body: slice,
      partLabel: `Part ${p + 1} of ${totalParts} (rows ${p * chunkSize + 1}–${p * chunkSize + slice.length})`,
      footerLabel,
    });
    doc.save(`${baseName}_part${p + 1}_of_${totalParts}.pdf`);
  }
  return { parts: totalParts, zipped: false };
}
