import { useI18n } from "./i18n";

/** The loading page. index.html holds the same markup and its styles, so nothing jumps when the app takes over. */
export function Splash() {
  const { t } = useI18n();
  return (
    <div className="r-splash" role="status" aria-label={t("splash.loading")}>
      <img src="/icon.svg" alt="" />
      Rally
      <i />
    </div>
  );
}
