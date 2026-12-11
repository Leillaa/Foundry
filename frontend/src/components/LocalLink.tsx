import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, type LinkProps, type NavLinkProps } from "react-router-dom";
import { pathInLanguage } from "../i18n";

/** An address of the site in the current language: /shop → /ru/shop. */
export function useLocalPath() {
  const { i18n } = useTranslation();
  return (path: string) => pathInLanguage(path, i18n.language);
}

/** A link inside the site that keeps the current language. */
export const LocalLink = forwardRef<HTMLAnchorElement, LinkProps & { to: string }>(function LocalLink({ to, ...rest }, ref) {
  const local = useLocalPath();
  return <Link ref={ref} to={local(to)} {...rest} />;
});

export function LocalNavLink({ to, ...rest }: NavLinkProps & { to: string }) {
  const local = useLocalPath();
  return <NavLink to={local(to)} end={to === "/"} {...rest} />;
}
