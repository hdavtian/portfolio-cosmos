import { useEffect } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { mediaUrl } from "../../../lib/api/release";
import { trackEvent } from "../../../lib/analytics";
import { useReleaseQuery } from "../../../lib/query/contentQueries";
import { useBackdropTint } from "../lib/backdropTint";
import { cleanCommentHtml } from "../lib/commentHtml";
import { creditSections } from "../lib/credits";
import "../../../styles/showcase-credits.css";

/**
 * The Credits page (HD-24): the categories down a left column, in the order
 * set in the admin, and the chosen category's credits beside them. Each
 * category has its own address, /credits/:category, so a link can point at
 * one; /credits shows the first.
 */
export function ShowcaseCreditsPage() {
  const { data, isPending, isError } = useReleaseQuery();
  const { setTint } = useBackdropTint();
  const navigate = useNavigate();
  const { category: chosenSlug } = useParams();

  useEffect(() => {
    setTint(null);
  }, [setTint]);

  // A new category starts at the top of the page.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [chosenSlug]);

  // Escape leaves, like the resume and project pages.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      navigate("/");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  if (isPending || isError) {
    return (
      <div className="showcase-resume">
        <p className="showcase-label">{isPending ? "Loading credits…" : "The credits could not be loaded. Refresh to try again."}</p>
      </div>
    );
  }

  const sections = creditSections(data);
  // Nothing published yet: there is no Credits page, and the footer has no link to it.
  if (sections.length === 0) return <Navigate to="/" replace />;

  const current = chosenSlug ? sections.find((section) => section.category.slug === chosenSlug) : sections[0];
  // An address for a category that is gone, or empty, falls back to the first.
  if (!current) return <Navigate to="/credits" replace />;

  // Laid out as the resume is, on its classes: the title and the categories in
  // the sticky left column, the chosen category on the veil beside them.
  return (
    <article className="showcase-resume showcase-credits">
      <header className="showcase-resume__intro">
        <Link to="/" className="showcase-back showcase-resume__back">
          <span className="showcase-back__arrow" aria-hidden="true" />
          Back
        </Link>
        <h1 className="showcase-resume__name">Credits</h1>
        <p className="showcase-resume__summary">With thanks to the people and projects whose work this site is built on.</p>

        <nav className="showcase-resume__jump showcase-credits__categories" aria-label="Credit categories">
          {sections.map(({ category }) => (
            <Link
              key={category.slug}
              to={`/credits/${category.slug}`}
              aria-current={category.slug === current.category.slug ? "page" : undefined}
            >
              {category.name}
            </Link>
          ))}
        </nav>
      </header>

      <section className="showcase-resume__record" aria-labelledby="credits-category">
        <div>
          <h2 id="credits-category" className="showcase-label showcase-resume__heading">
            {current.category.name}
          </h2>
          <ul className="showcase-resume__jobs">
            {current.items.map((credit) => {
              const image = credit.mediaId ? mediaUrl(data, credit.mediaId) : "";
              const alt = credit.mediaId ? (data.media[credit.mediaId]?.altText ?? "") : "";
              const description = cleanCommentHtml(credit.description);
              return (
                <li key={credit.slug} className={`showcase-resume__job showcase-credits__item${image ? " has-image" : ""}`}>
                  {image ? <img className="showcase-credits__image" src={image} alt={alt} loading="lazy" /> : null}
                  <div className="showcase-credits__text">
                    <h3 className="showcase-resume__company">{credit.title}</h3>
                    {description ? (
                      <div className="showcase-credits__description" dangerouslySetInnerHTML={{ __html: description }} />
                    ) : null}
                    {credit.url ? (
                      <a
                        className="showcase-resume__link showcase-credits__link"
                        href={credit.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          trackEvent("showcase_credit_link_click", {
                            credit: credit.slug,
                            category: credit.categorySlug,
                            url: credit.url,
                          })
                        }
                      >
                        {credit.linkLabel || credit.url}
                      </a>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </article>
  );
}
