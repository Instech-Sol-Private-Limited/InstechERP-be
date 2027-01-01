// Small helpers for the text of emails. Received HTML is never trusted here: the browser cleans it and shows it in a closed frame.
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The plain version that goes along with every email.
const toText = (html) =>
  String(html || '')
    .replace(/\r?\n/g, ' ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|ul|ol)>/gi, '\n\n')
    .replace(/<br[^>]*>|<\/(div|h[1-6]|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e])
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const FONT = "font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#15171B";
const plainLayout = (html) => `<div style="${FONT}">${html}</div>`;

// Tables and inline styles, because that is what every mail program understands.
const brandedLayout = (html, company) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6F5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E4E8E6;border-radius:12px">
<tr><td style="padding:20px 28px;border-bottom:1px solid #E4E8E6;${FONT};font-size:17px;font-weight:bold"><span style="display:inline-block;width:10px;height:10px;border-radius:5px;background:#40BA93;margin-right:10px"></span>${escapeHtml(company.name)}</td></tr>
<tr><td style="padding:24px 28px;${FONT}">${html}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #E4E8E6;${FONT};font-size:12px;color:#666B73">${[company.name, company.address, company.phone, company.email].filter(Boolean).map((v) => escapeHtml(v).replace(/\r?\n/g, ', ')).join('<br>')}</td></tr>
</table></td></tr></table>`;

const layout = (html, branded, company) => (branded ? brandedLayout(html, company) : plainLayout(html));

module.exports = { escapeHtml, layout, toText };
