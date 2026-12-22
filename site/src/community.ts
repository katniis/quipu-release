import { fmtFeedbackDate, makeStarsEl, readApiError, type PublicReview } from "./feedback-shared";

function renderReviews(list: HTMLElement, reviews: PublicReview[]): void {
  list.replaceChildren();
  list.hidden = reviews.length === 0;
  if (!reviews.length) return;

  for (const r of reviews) {
    const card = document.createElement("article");
    card.className = "rev-card";

    const top = document.createElement("div");
    top.className = "rev-top";
    top.append(makeStarsEl(r.rating));

    const date = document.createElement("time");
    date.className = "rev-date";
    date.dateTime = r.createdAt;
    date.textContent = fmtFeedbackDate(r.createdAt);
    top.append(date);

    const quote = document.createElement("p");
    quote.className = "rev-quote";
    quote.textContent = r.message;

    const who = document.createElement("div");
    who.className = "rev-who";
    const name = document.createElement("strong");
    name.textContent = r.name;
    who.append(name);
    if (r.role) {
      const role = document.createElement("span");
      role.textContent = r.role;
      who.append(role);
    }

    card.append(top, quote, who);
    list.append(card);
  }
}

function setFormStatus(el: HTMLElement | null, message: string, kind: "ok" | "err" | ""): void {
  if (!el) return;
  el.textContent = message;
  el.className = kind ? `form-status is-${kind}` : "form-status";
}

function initStarPicker(form: HTMLFormElement): () => number {
  const buttons = Array.from(form.querySelectorAll<HTMLButtonElement>(".star-btn"));
  const input = form.querySelector<HTMLInputElement>('input[name="rating"]');
  let rating = 5;

  const paint = (value: number) => {
    rating = value;
    if (input) input.value = String(value);
    buttons.forEach((btn) => {
      const v = Number(btn.dataset.star || 0);
      btn.classList.toggle("is-on", v <= value);
      btn.setAttribute("aria-checked", String(v === value));
    });
  };

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => paint(Number(btn.dataset.star || 5)));
  });
  paint(5);

  return () => rating;
}

export async function initCommunity(): Promise<void> {
  const reviewsList = document.getElementById("reviews-list");
  const reviewForm = document.getElementById("review-form") as HTMLFormElement | null;
  const reviewStatus = document.getElementById("review-status");
  const suggestionForm = document.getElementById("suggestion-form") as HTMLFormElement | null;
  const suggestionStatus = document.getElementById("suggestion-status");

  if (reviewsList) {
    try {
      const res = await fetch("/api/reviews", { headers: { Accept: "application/json" } });
      if (!res.ok) {
        renderReviews(reviewsList, []);
      } else {
        const data = (await res.json()) as { reviews?: PublicReview[] };
        renderReviews(reviewsList, Array.isArray(data.reviews) ? data.reviews : []);
      }
    } catch {
      renderReviews(reviewsList, []);
    }
  }

  if (reviewForm) {
    const getRating = initStarPicker(reviewForm);
    const submitBtn = reviewForm.querySelector<HTMLButtonElement>('button[type="submit"]');

    reviewForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(reviewForm);
      const payload = {
        name: String(fd.get("name") ?? "").trim(),
        role: String(fd.get("role") ?? "").trim(),
        rating: getRating(),
        message: String(fd.get("message") ?? "").trim(),
        website: String(fd.get("website") ?? "").trim(),
      };

      if (payload.name.length < 2) {
        setFormStatus(reviewStatus, "Please enter your name (at least 2 characters).", "err");
        return;
      }
      if (payload.message.length < 6) {
        setFormStatus(reviewStatus, "Please write a short review (at least 6 characters).", "err");
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      setFormStatus(reviewStatus, "Sending…", "");
      try {
        const res = await fetch("/api/reviews", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          setFormStatus(
            reviewStatus,
            await readApiError(res, "Could not submit your review."),
            "err",
          );
          return;
        }
        reviewForm.reset();
        const fiveBtn = reviewForm.querySelector<HTMLButtonElement>('.star-btn[data-star="5"]');
        fiveBtn?.click();
        setFormStatus(
          reviewStatus,
          "Thanks! Your review was sent privately and will appear once approved.",
          "ok",
        );
      } catch {
        setFormStatus(reviewStatus, "Network error — please try again.", "err");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  if (suggestionForm) {
    const submitBtn = suggestionForm.querySelector<HTMLButtonElement>('button[type="submit"]');

    suggestionForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(suggestionForm);
      const payload = {
        name: String(fd.get("name") ?? "").trim(),
        category: String(fd.get("category") ?? "Feature"),
        message: String(fd.get("message") ?? "").trim(),
        website: String(fd.get("website") ?? "").trim(),
      };

      if (payload.message.length < 6) {
        setFormStatus(
          suggestionStatus,
          "Please write your suggestion (at least 6 characters).",
          "err",
        );
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      setFormStatus(suggestionStatus, "Sending…", "");
      try {
        const res = await fetch("/api/suggestions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          setFormStatus(
            suggestionStatus,
            await readApiError(res, "Could not submit your suggestion."),
            "err",
          );
          return;
        }
        suggestionForm.reset();
        setFormStatus(
          suggestionStatus,
          "Got it! Your suggestion went straight to the maker.",
          "ok",
        );
      } catch {
        setFormStatus(suggestionStatus, "Network error — please try again.", "err");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
}
