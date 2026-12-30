import { shortAddress } from "@/components/SiteLayout";
import Story from "@/components/Story";

// The top of an organization's home page. The setup page's preview draws this same piece, so what
// an owner sees while editing is what donors get.
export default function OrgHero({ org, children }) {
  const hero = org.theme?.hero_image || "/stock/sanctuary.jpg";
  const city = shortAddress(org.address);
  const title = org.theme?.hero_title || "";
  const words = (title || org.name).trim().split(/\s+/);
  const long = (title || org.name).length > 22;
  const marble = org.theme?.layout === "marble";
  return (
    <section className={`org-hero${marble ? " marble" : ""}`}>
      {!marble && <img className="hero-image" src={hero} alt="" />}
      {!marble && <div className="hero-shade" />}
      <div className="wrap hero-inner">
        <div className="hero-copy">
          {marble ? (
            <>
              {org.theme?.hebrew_name && <div className="hero-hebrew" dir="rtl" lang="he">{org.theme.hebrew_name}</div>}
              {org.theme?.story_pages && !title ? <h1 className="sr-only">{org.name}</h1> : <h1>{title || org.name}</h1>}
              <div className="hero-rule" />
              {org.about_text && <Story text={org.about_text} id="hero-story" />}
            </>
          ) : (
            <>
              {city && <div className="eyebrow">{city}</div>}
              <h1 className={long ? "long" : ""} dir="auto">{words.slice(0, -1).join(" ")}{words.length > 1 && <br />}{words[words.length - 1]}<span>.</span></h1>
              <p dir="auto" style={{ whiteSpace: "pre-line" }}>{org.about_text || `Support ${org.name}. Every gift makes a difference.`}</p>
            </>
          )}
          <div className="hero-actions">{children}</div>
        </div>
      </div>
    </section>
  );
}
