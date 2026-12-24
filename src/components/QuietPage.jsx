import NerBadge from "@/components/NerBadge";

// The plain page an archived campaign leaves behind: a few lines in the middle, the badge in the bottom right corner
export default function QuietPage({ children }) {
  return (
    <div className="ner support-page">
      <main>{children}</main>
      <footer><NerBadge name="Ner Media Group" /></footer>
    </div>
  );
}
