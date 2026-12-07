import { nativeLanguageName, SYSTEM_LANGUAGE } from "@t3tools/client-runtime/locales";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react";

import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { type SettingsSearchItemId, useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const SYSTEM_DEFAULT_LABEL = msg("System default");

/**
 * The UI language picker. Shared by Settings → General and Settings → Appearance; both rows
 * edit the same `settings.language` preference, each under its own search id so the anchor
 * ids stay unique per page.
 */
export function LanguageSettingRow(props: { readonly searchId: SettingsSearchItemId }) {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const languageValue = SUPPORTED_LOCALES.includes(settings.language)
    ? settings.language
    : SYSTEM_LANGUAGE;

  return (
    <SettingsRow
      {...setting(props.searchId)}
      description={<T>System default follows your browser or OS language.</T>}
      resetAction={
        settings.language !== DEFAULT_UNIFIED_SETTINGS.language ? (
          <SettingResetButton
            ariaLabel={gt`Reset language to default`}
            onClick={() =>
              updateSettings({
                language: DEFAULT_UNIFIED_SETTINGS.language,
              })
            }
          />
        ) : null
      }
      control={
        <Select
          value={languageValue}
          onValueChange={(value) => {
            if (value) {
              updateSettings({ language: value });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Language`}>
            <SelectValue>
              {languageValue === SYSTEM_LANGUAGE
                ? m(SYSTEM_DEFAULT_LABEL)
                : nativeLanguageName(languageValue)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={SYSTEM_LANGUAGE}>
              {m(SYSTEM_DEFAULT_LABEL)}
            </SelectItem>
            {SUPPORTED_LOCALES.map((locale) => (
              <SelectItem hideIndicator key={locale} value={locale}>
                {nativeLanguageName(locale)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
