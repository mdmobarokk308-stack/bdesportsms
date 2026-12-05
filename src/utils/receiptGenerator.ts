import { Transaction } from '../types';

/**
 * Generates and downloads a clean, branded graphical receipt image (.png)
 * for a given transaction.
 */
export function downloadTransactionReceipt(transaction: Transaction, appName: string = 'BD ESPORTS MS'): void {
  const canvas = document.createElement('canvas');
  const width = 800;
  const height = 1000;
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#090e1a');
  bgGrad.addColorStop(0.5, '#0d1527');
  bgGrad.addColorStop(1, '#050811');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Decorative border
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, width - 40, height - 40);

  // Top header gradient accent bar
  const topAccent = ctx.createLinearGradient(20, 20, width - 20, 20);
  topAccent.addColorStop(0, '#f59e0b');
  topAccent.addColorStop(0.5, '#eab308');
  topAccent.addColorStop(1, '#10b981');
  ctx.fillStyle = topAccent;
  ctx.fillRect(20, 20, width - 40, 8);

  // Header Title
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(appName.toUpperCase(), width / 2, 75);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '14px monospace';
  ctx.fillText('OFFICIAL TRANSACTION RECEIPT', width / 2, 102);

  // Divider
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(50, 125);
  ctx.lineTo(width - 50, 125);
  ctx.stroke();
  ctx.setLineDash([]);

  // Amount badge section
  const amountBoxY = 145;
  const isPositive = transaction.type === 'deposit' || transaction.type === 'match_prize';
  
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(50, amountBoxY, width - 100, 120);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(50, amountBoxY, width - 100, 120);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px sans-serif';
  ctx.fillText('TRANSACTION AMOUNT', width / 2, amountBoxY + 32);

  ctx.fillStyle = isPositive ? '#10b981' : '#f43f5e';
  ctx.font = 'bold 44px sans-serif';
  const prefix = isPositive ? '+' : '-';
  ctx.fillText(`${prefix} ৳${transaction.amount}`, width / 2, amountBoxY + 82);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '12px monospace';
  ctx.fillText(transaction.status === 'approved' ? 'STATUS: COMPLETED / VERIFIED' : transaction.status === 'pending' ? 'STATUS: PENDING VERIFICATION' : 'STATUS: REJECTED', width / 2, amountBoxY + 108);

  // Details List
  const detailsStartY = 300;
  const rowHeight = 44;
  let currentRow = 0;

  const details: Array<{ label: string; value: string; color?: string }> = [
    { label: 'Receipt / Txn ID', value: transaction.id || 'N/A' },
    { label: 'Order ID', value: transaction.orderId || transaction.id || 'N/A' },
    { label: 'Type', value: (transaction.type || '').toUpperCase() },
    { label: 'Description', value: transaction.description || 'Transaction' },
    { label: 'Date & Time', value: transaction.date || new Date().toLocaleString() },
  ];

  if (transaction.targetUid) {
    details.push({ label: 'Player UID', value: transaction.targetUid, color: '#38bdf8' });
  }

  if (transaction.method) {
    details.push({ label: 'Payment Method', value: transaction.method });
  }

  if (transaction.trxId) {
    details.push({ label: 'TrxID', value: transaction.trxId, color: '#facc15' });
  }

  if (transaction.senderNumber) {
    details.push({ label: 'Sender Number', value: transaction.senderNumber });
  }

  if (transaction.deliveredCode) {
    const lines = transaction.deliveredCode.split('\n');
    details.push({ label: 'Delivered Voucher', value: lines[0], color: '#facc15' });
    if (lines[1]) {
      details.push({ label: 'Voucher PIN', value: lines[1], color: '#34d399' });
    }
  }

  ctx.textAlign = 'left';
  details.forEach((item) => {
    const y = detailsStartY + currentRow * rowHeight;
    if (y > height - 140) return; // protect overflow

    // Row alternating background
    if (currentRow % 2 === 0) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(50, y - 24, width - 100, 36);
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px sans-serif';
    ctx.fillText(item.label, 65, y);

    ctx.fillStyle = item.color || '#f1f5f9';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'right';

    // Truncate long value if needed
    let valStr = String(item.value);
    if (valStr.length > 36) {
      valStr = valStr.substring(0, 33) + '...';
    }
    ctx.fillText(valStr, width - 65, y);
    ctx.textAlign = 'left';

    currentRow++;
  });

  // Footer section
  const footerY = height - 90;
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(50, footerY - 20);
  ctx.lineTo(width - 50, footerY - 20);
  ctx.stroke();
  ctx.setLineDash([]);

  // Verified Stamp Watermark
  ctx.fillStyle = '#10b981';
  ctx.font = 'bold 12px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('✓ VERIFIED SYSTEM RECORD • 100% AUTHENTIC', width / 2, footerY + 5);

  ctx.fillStyle = '#64748b';
  ctx.font = '11px sans-serif';
  ctx.fillText('Thank you for using BD Esports MS. Keep this receipt for your records.', width / 2, footerY + 28);
  ctx.fillText(`Generated: ${new Date().toLocaleString()}`, width / 2, footerY + 46);

  // Trigger download
  const link = document.createElement('a');
  link.download = `receipt_${transaction.orderId || transaction.id || Date.now()}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
