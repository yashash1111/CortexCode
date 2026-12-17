function escapePdfText(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export interface ReceiptPdfInput {
  invoiceNumber: string;
  customerName: string;
  customerEmail: string;
  planName: string;
  billingPeriod: string;
  amountInrFormatted: string;
  currency: string;
  paymentDate: string;
  status: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  method: string;
}

/**
 * Generates a valid, cleanly aligned single-page PDF 1.4 receipt document
 * directly from verified PostgreSQL payment records.
 */
export function buildPaymentReceiptPdf(data: ReceiptPdfInput): Buffer {
  const lines: Array<{ text: string; size: number; bold?: boolean; y: number; x?: number }> = [
    { text: 'CORTEXCODE', size: 20, bold: true, x: 54, y: 745 },
    { text: 'PAYMENT RECEIPT / INVOICE', size: 11, bold: true, x: 54, y: 725 },
    { text: `Receipt No: ${data.invoiceNumber}`, size: 10, bold: true, x: 360, y: 745 },
    { text: `Date: ${data.paymentDate}`, size: 10, x: 360, y: 728 },
    { text: '------------------------------------------------------------------------------------------------', size: 9, x: 54, y: 705 },

    { text: 'BILL TO', size: 9, bold: true, x: 54, y: 682 },
    { text: data.customerName, size: 11, bold: true, x: 54, y: 666 },
    { text: data.customerEmail, size: 10, x: 54, y: 650 },

    { text: 'PAYMENT DETAILS', size: 9, bold: true, x: 54, y: 616 },
    { text: `Plan Purchased:        ${data.planName}`, size: 10, x: 54, y: 596 },
    { text: `Billing Period:        ${data.billingPeriod}`, size: 10, x: 54, y: 578 },
    { text: `Payment Status:        ${data.status.toUpperCase()}`, size: 10, x: 54, y: 560 },
    { text: `Payment Method:        ${data.method}`, size: 10, x: 54, y: 542 },
    { text: `Razorpay Order ID:     ${data.razorpayOrderId}`, size: 10, x: 54, y: 524 },
    { text: `Razorpay Payment ID:   ${data.razorpayPaymentId}`, size: 10, x: 54, y: 506 },

    { text: '------------------------------------------------------------------------------------------------', size: 9, x: 54, y: 482 },
    { text: `TOTAL PAID (${data.currency}):`, size: 12, bold: true, x: 54, y: 458 },
    { text: data.amountInrFormatted, size: 14, bold: true, x: 420, y: 458 },
    { text: 'Tax Note: No separate GST/tax breakdown calculated on this receipt.', size: 9, x: 54, y: 432 },
    { text: '------------------------------------------------------------------------------------------------', size: 9, x: 54, y: 414 },
    { text: 'Thank you for choosing CortexCode. This receipt was generated from verified server records.', size: 9, x: 54, y: 390 },
  ];

  const streamOps = lines
    .map((l) => {
      const font = l.bold ? '/F2' : '/F1';
      return `BT ${font} ${l.size} Tf ${l.x ?? 54} ${l.y} Td (${escapePdfText(l.text)}) Tj ET`;
    })
    .join('\n');

  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n'
  );
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');
  objects.push(
    `6 0 obj\n<< /Length ${Buffer.byteLength(streamOps, 'utf8')} >>\nstream\n${streamOps}\nendstream\nendobj\n`
  );

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
