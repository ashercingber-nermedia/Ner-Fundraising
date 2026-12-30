// The message an organization sends with a team's link (Admin > Teams). Saved in organizations.theme.share_message.
export const shareMessage = (org) => org?.theme?.share_message || `Please support ${org?.name || "our campaign"}.\n\nDonate online: {link}`;

// {link} becomes the team's link; a message without it gets the link at the end, so it is never left out.
export const shareText = (message, link) =>
  message.includes("{link}") ? message.split("{link}").join(link) : `${message.trim()}\n\nDonate online: ${link}`;

// Picks the cell numbers and emails out of a pasted list (names next to them are fine).
export function readRecipients(input) {
  const emails = new Set(), phones = new Set(), skipped = [];
  for (const line of String(input).split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean)) {
    let rest = line.replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, (m) => { emails.add(m.toLowerCase().replace(/\.$/, "")); return " "; });
    let found = rest !== line;
    rest.replace(/(?<!\d)(?:\+?1[\s.-]*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(?!\d)/g, (m) => { phones.add(m.replace(/\D/g, "").slice(-10)); found = true; return " "; });
    if (!found) skipped.push(line);
  }
  return { phones: [...phones], emails: [...emails], skipped };
}
