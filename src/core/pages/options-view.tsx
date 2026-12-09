/** Extension settings page: saving destination, content options, bulk behavior, and shortcut. */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { originPattern } from '../../obsidian/rest';
import { parseVaultRules, type VaultRules } from '../../obsidian/vault';
import { errorText } from '../../shared/error-text';
import { userMessage } from '../../shared/errors';
import { send } from '../../shared/messages';
import { loadSettings, obsidianMode, saveSettings, type Settings } from '../../shared/settings';
import {
  canUseFolders,
  folderAccess,
  loadFolderHandle,
  requestFolderAccess,
  saveFolderHandle,
  type FolderAccess,
} from '../../sinks/folder-handle';
import { Logo } from '../../ui/logo';
import { wasPickerCancelled, watchWindowEvent } from './chrome-events';
import { openShortcutSettings, useShortcut } from './hooks';
import { ChoiceSelect, FieldBox, fmt, InlineAction, PushButton, type SelectOption } from './ui-kit';

type PatchSettings = (patch: Partial<Settings>) => Promise<void>;

function ToggleRow({
  checked,
  labelKey,
  hintKey,
  onToggle,
}: {
  checked: boolean;
  labelKey: string;
  hintKey?: string;
  onToggle: (next: boolean) => void;
}) {
  return (
    <label class="check">
      <input
        checked={checked}
        type="checkbox"
        onChange={(ev) => onToggle(ev.currentTarget.checked)}
      />
      <span>
        {fmt(labelKey)}
        {hintKey && <small class="hint">{fmt(hintKey)}</small>}
      </span>
    </label>
  );
}

function SelectField<T extends string>({
  captionKey,
  value,
  disabled,
  choices,
  onSelect,
}: {
  captionKey: string;
  value: T;
  disabled?: boolean;
  choices: readonly [T, string][];
  onSelect: (next: T) => void;
}) {
  const options: SelectOption<T>[] = choices.map(([val, key]) => ({
    value: val,
    label: fmt(key),
  }));
  return (
    <FieldBox caption={fmt(captionKey)}>
      <ChoiceSelect disabled={disabled} options={options} value={value} onSelect={onSelect} />
    </FieldBox>
  );
}

function FolderSelector({
  onFolderChange,
  onActivateFolder,
}: {
  onFolderChange: () => void;
  onActivateFolder: () => Promise<void>;
}) {
  const [dir, setDir] = useState<FileSystemDirectoryHandle | null>(null);
  const [perm, setPerm] = useState<FolderAccess>('not-chosen');
  const [errText, setErrText] = useState<string | null>(null);

  const inspect = useCallback(async (): Promise<void> => {
    try {
      const handle = await loadFolderHandle();
      const state = await folderAccess(handle);
      setDir(handle);
      setPerm(state);
    } catch {
      setDir(null);
      setPerm('not-chosen');
    }
  }, []);

  useEffect(() => {
    void inspect();
  }, [inspect]);

  const grantNow = async (): Promise<void> => {
    await requestFolderAccess(dir).catch(() => {});
    await inspect();
    onFolderChange();
  };

  const browse = async (): Promise<void> => {
    try {
      const chosen = await window.showDirectoryPicker({
        id: 'export-folder',
        mode: 'readwrite',
        startIn: 'documents',
      });
      await saveFolderHandle(chosen);
      await onActivateFolder();
      setErrText(null);
      await inspect();
      onFolderChange();
    } catch (err) {
      if (!wasPickerCancelled(err)) {
        setErrText(fmt('optionsFolderError', userMessage(err)));
      }
    }
  };

  return (
    <div class="folder">
      <p>{dir ? fmt('optionsFolderChosen', dir.name) : fmt('optionsFolderNotChosen')}</p>
      {perm === 'prompt' && (
        <p class="warn">
          {`${fmt('optionsFolderNeedsAccess')} `}
          <InlineAction label={fmt('optionsGrantAccess')} onPress={() => void grantNow()} />
        </p>
      )}
      {perm === 'denied' && <p class="warn">{fmt('optionsFolderDenied')}</p>}
      {errText && <p class="error">{errText}</p>}
      <p>
        <PushButton
          label={fmt(dir ? 'optionsChangeFolder' : 'optionsChooseFolder')}
          onPress={() => void browse()}
        />
      </p>
      <small class="hint">{fmt('optionsFolderPickerHint')}</small>
    </div>
  );
}

function ObsidianRestConfig({ settings, patch }: { settings: Settings; patch: PatchSettings }) {
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<{ ok: boolean; text: string; config: boolean } | null>(null);

  const runCheck = async (): Promise<void> => {
    setProbing(true);
    try {
      const pattern = originPattern(settings.obsidianUrl);
      const allowed = pattern
        ? await chrome.permissions.request({ origins: [pattern] }).catch(() => false)
        : false;
      if (!allowed) {
        setProbe({ ok: false, text: fmt('optionsObsidianNoAccess'), config: false });
        return;
      }
      const reply = await send('background', 'obsidian:check', {});
      setProbe({
        ok: true,
        text: fmt(reply.config ? 'optionsObsidianOkConfig' : 'optionsObsidianOk'),
        config: reply.config,
      });
    } catch (err) {
      setProbe({ ok: false, text: errorText(err), config: false });
    } finally {
      setProbing(false);
    }
  };

  return (
    <>
      <p class="hint">{fmt('optionsObsidianSteps')}</p>

      <FieldBox caption={fmt('optionsObsidianUrl')} hint={fmt('optionsObsidianUrlHint')}>
        <input
          placeholder="https://127.0.0.1:27124"
          type="url"
          value={settings.obsidianUrl}
          onChange={(ev) => void patch({ obsidianUrl: ev.currentTarget.value })}
        />
      </FieldBox>

      <FieldBox caption={fmt('optionsObsidianKey')} hint={fmt('optionsObsidianKeyHint')}>
        <input
          autocomplete="off"
          type="password"
          value={settings.obsidianKey}
          onChange={(ev) => void patch({ obsidianKey: ev.currentTarget.value.trim() })}
        />
      </FieldBox>

      <p>
        <PushButton
          disabled={probing}
          label={fmt('optionsObsidianCheck')}
          onPress={() => void runCheck()}
        />
      </p>
      {probe && <p class={probe.ok ? 'ok' : 'error'}>{probe.text}</p>}

      <FieldBox caption={fmt('optionsObsidianFolder')} hint={fmt('optionsObsidianFolderHint')}>
        <input
          placeholder="AI Chats"
          type="text"
          value={settings.obsidianFolder}
          onChange={(ev) => void patch({ obsidianFolder: ev.currentTarget.value })}
        />
      </FieldBox>

      {!probe?.config && (
        <>
          <FieldBox
            caption={fmt('optionsObsidianAttachments')}
            hint={fmt('optionsObsidianAttachmentsHint')}
          >
            <input
              placeholder="Attachments"
              type="text"
              value={settings.obsidianAttachments}
              onChange={(ev) => void patch({ obsidianAttachments: ev.currentTarget.value })}
            />
          </FieldBox>
          <ToggleRow
            checked={settings.obsidianMarkdownLinks}
            labelKey="optionsObsidianMarkdownLinks"
            onToggle={(obsidianMarkdownLinks) => void patch({ obsidianMarkdownLinks })}
          />
        </>
      )}
    </>
  );
}

async function readVaultRules(): Promise<VaultRules | null> {
  try {
    const root = await loadFolderHandle();
    if (!root || (await folderAccess(root)) !== 'granted') return null;
    const dotObsidian = await root.getDirectoryHandle('.obsidian');
    const configText = await dotObsidian
      .getFileHandle('app.json')
      .then((fh) => fh.getFile())
      .then((file) => file.text())
      .catch(() => null);
    return parseVaultRules(root.name, configText);
  } catch {
    return null;
  }
}

function describeVaultRules(rules: VaultRules): string {
  const filesPart =
    rules.attachments.kind === 'beside'
      ? fmt('optionsVaultFilesBeside')
      : rules.attachments.kind === 'beside-sub'
        ? fmt('optionsVaultFilesBesideSub', rules.attachments.dir)
        : rules.attachments.kind === 'shared'
          ? fmt('optionsVaultFilesShared', rules.attachments.dir)
          : fmt('optionsVaultFilesChat');
  const linksPart = fmt(rules.wiki ? 'optionsVaultWikilinks' : 'optionsVaultMarkdownLinks');
  return `${fmt('optionsVaultRules', rules.name)} ${filesPart} ${linksPart}`;
}

function VaultOptions({ settings, patch }: { settings: Settings; patch: PatchSettings }) {
  const [vaultRules, setVaultRules] = useState<VaultRules | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    const sync = (): void => {
      void readVaultRules().then((found) => {
        if (active) setVaultRules(found);
      });
    };
    sync();
    const unwatch = watchWindowEvent('focus', sync);
    return () => {
      active = false;
      unwatch();
    };
  }, []);

  return (
    <>
      <ToggleRow
        checked={settings.obsidian}
        hintKey="optionsObsidianHint"
        labelKey="optionsObsidian"
        onToggle={(obsidian) => void patch({ obsidian })}
      />
      {settings.obsidian && vaultRules === null && <p class="warn">{fmt('optionsVaultMissing')}</p>}
      {settings.obsidian && (
        <>
          <FieldBox caption={fmt('optionsObsidianFolder')} hint={fmt('optionsObsidianFolderHint')}>
            <input
              placeholder="AI Chats"
              type="text"
              value={settings.obsidianFolder}
              onChange={(ev) => void patch({ obsidianFolder: ev.currentTarget.value })}
            />
          </FieldBox>
          {vaultRules && <p class="hint">{describeVaultRules(vaultRules)}</p>}
        </>
      )}
    </>
  );
}

function RegistryBox() {
  const [count, setCount] = useState<number | null>(null);

  const reload = useCallback((): void => {
    void send('background', 'registry:count', {}).then(
      (reply) => setCount(reply.count),
      () => setCount(null),
    );
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const clearAll = async (): Promise<void> => {
    if (!confirm(fmt('optionsRegistryConfirm'))) return;
    await send('background', 'registry:clear', {}).catch(() => {});
    reload();
  };

  return (
    <div class="field">
      <p>
        <span>{count === null ? fmt('optionsRegistry') : fmt('optionsRegistryCount', count)}</span>
        <PushButton
          disabled={!count}
          label={fmt('optionsRegistryClear')}
          onPress={() => void clearAll()}
        />
      </p>
      <small class="hint">{fmt('optionsRegistryHint')}</small>
    </div>
  );
}

export function OptionsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [vaultKey, setVaultKey] = useState(0);
  const shortcut = useShortcut();
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = fmt('optionsTitle');
    let active = true;
    void loadSettings().then((loaded) => {
      if (active) setSettings(loaded);
    });
    return () => {
      active = false;
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const patch: PatchSettings = useCallback(async (delta) => {
    const saved = await saveSettings(delta);
    setSettings(saved);
    setToastVisible(true);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastVisible(false);
      toastTimerRef.current = null;
    }, 1500);
  }, []);

  if (!settings) return null;

  const foldersOk = canUseFolders();
  const destinationChoices: readonly {
    value: Settings['destination'];
    labelKey: string;
    hintKey?: string;
    disabled?: boolean;
  }[] = [
    { value: 'downloads', labelKey: 'optionsDestinationDownloads' },
    {
      value: 'folder',
      labelKey: 'optionsDestinationFolder',
      hintKey: 'optionsDestinationFolderHint',
      disabled: !foldersOk && settings.destination !== 'folder',
    },
    {
      value: 'obsidian',
      labelKey: 'optionsDestinationObsidian',
      hintKey: 'optionsDestinationObsidianHint',
    },
  ];

  return (
    <main>
      <header class="app-header">
        <Logo class="logo" />
        <h1>{fmt('optionsTitle')}</h1>
      </header>

      <section>
        <h2>{fmt('optionsSectionSaving')}</h2>
        <fieldset class="choice">
          <legend>{fmt('optionsDestination')}</legend>
          {destinationChoices.map((choice) => (
            <label class="check" key={choice.value}>
              <input
                checked={settings.destination === choice.value}
                disabled={choice.disabled}
                name="destination"
                type="radio"
                value={choice.value}
                onChange={() => void patch({ destination: choice.value })}
              />
              <span>
                {fmt(choice.labelKey)}
                {choice.hintKey && <small class="hint">{fmt(choice.hintKey)}</small>}
              </span>
            </label>
          ))}
        </fieldset>

        {!foldersOk && (
          <p class="warn">
            {fmt('optionsFolderUnsupported')}
            {'brave' in navigator ? ` ${fmt('optionsFolderBrave')}` : ''}
          </p>
        )}

        {settings.destination === 'obsidian' ? (
          <ObsidianRestConfig patch={patch} settings={settings} />
        ) : settings.destination === 'folder' && foldersOk ? (
          <>
            <FolderSelector
              onActivateFolder={() => patch({ destination: 'folder' })}
              onFolderChange={() => setVaultKey((k) => k + 1)}
            />
            <VaultOptions key={vaultKey} patch={patch} settings={settings} />
          </>
        ) : (
          <FieldBox caption={fmt('optionsRootFolder')} hint={fmt('optionsRootFolderHint')}>
            <input
              placeholder="AI Chats"
              type="text"
              value={settings.rootFolder}
              onChange={(ev) => void patch({ rootFolder: ev.currentTarget.value })}
            />
          </FieldBox>
        )}

        <ToggleRow
          checked={settings.includePlatformInFolderName}
          hintKey="optionsIncludePlatformHint"
          labelKey="optionsIncludePlatform"
          onToggle={(includePlatformInFolderName) => void patch({ includePlatformInFolderName })}
        />
      </section>

      <section>
        <h2>{fmt('optionsSectionContent')}</h2>
        <SelectField
          captionKey="optionsArtifactVersions"
          choices={[
            ['latest', 'optionsArtifactVersionsLatest'],
            ['all', 'optionsArtifactVersionsAll'],
          ]}
          disabled={!settings.saveAttachments}
          value={settings.artifactVersions}
          onSelect={(artifactVersions) => void patch({ artifactVersions })}
        />

        <ToggleRow
          checked={settings.saveThinking}
          labelKey="optionsSaveThinking"
          onToggle={(saveThinking) => void patch({ saveThinking })}
        />

        <ToggleRow
          checked={settings.saveToolCalls}
          hintKey="optionsSaveToolCallsHint"
          labelKey="optionsSaveToolCalls"
          onToggle={(saveToolCalls) => void patch({ saveToolCalls })}
        />

        <SelectField
          captionKey="optionsToolCallDetail"
          choices={[
            ['compact', 'optionsToolCallDetailCompact'],
            ['full', 'optionsToolCallDetailFull'],
          ]}
          disabled={!settings.saveToolCalls}
          value={settings.toolCallDetail}
          onSelect={(toolCallDetail) => void patch({ toolCallDetail })}
        />

        <SelectField
          captionKey="optionsClaudeBranches"
          choices={[
            ['active', 'optionsClaudeBranchesActive'],
            ['all', 'optionsClaudeBranchesAll'],
          ]}
          value={settings.claudeBranches}
          onSelect={(claudeBranches) => void patch({ claudeBranches })}
        />
      </section>

      <section>
        <h2>{fmt('optionsSectionBulk')}</h2>
        <SelectField
          captionKey="optionsFolderExists"
          choices={[
            ['copy', 'optionsFolderExistsCopy'],
            ['overwrite', 'optionsFolderExistsOverwrite'],
          ]}
          disabled={obsidianMode(settings)}
          value={settings.onFolderExists}
          onSelect={(onFolderExists) => void patch({ onFolderExists })}
        />

        <ToggleRow
          checked={settings.skipUnchanged}
          hintKey="optionsSkipUnchangedHint"
          labelKey="optionsSkipUnchanged"
          onToggle={(skipUnchanged) => void patch({ skipUnchanged })}
        />

        <FieldBox caption={fmt('optionsDelay')} hint={fmt('optionsDelayHint')}>
          <input
            min={0}
            step={100}
            type="number"
            value={settings.delayBetweenChatsMs}
            onChange={(ev) => {
              const num = Number(ev.currentTarget.value);
              if (Number.isFinite(num) && num >= 0) {
                void patch({ delayBetweenChatsMs: num });
              }
            }}
          />
        </FieldBox>

        <SelectField
          captionKey="optionsReport"
          choices={[
            ['on-errors', 'optionsReportOnErrors'],
            ['always', 'optionsReportAlways'],
            ['never', 'optionsReportNever'],
          ]}
          value={settings.writeReport}
          onSelect={(writeReport) => void patch({ writeReport })}
        />

        <RegistryBox />
      </section>

      <section>
        <h2>{fmt('optionsSectionShortcut')}</h2>
        {shortcut !== undefined && (
          <p>{shortcut ? fmt('optionsShortcutCurrent', shortcut) : fmt('popupShortcutNotSet')}</p>
        )}
        <p>
          <PushButton
            label={fmt('optionsShortcutChange')}
            onPress={() => void openShortcutSettings()}
          />
        </p>

        <ToggleRow
          checked={settings.showNotifications}
          labelKey="optionsShowNotifications"
          onToggle={(showNotifications) => void patch({ showNotifications })}
        />

        <ToggleRow
          checked={settings.showPageButton}
          hintKey="optionsShowPageButtonHint"
          labelKey="optionsShowPageButton"
          onToggle={(showPageButton) => void patch({ showPageButton })}
        />
      </section>

      <p class="muted">{fmt('optionsMoreLater')}</p>
      <p aria-live="polite" class="ok saved">
        {toastVisible ? fmt('optionsSaved') : ''}
      </p>
    </main>
  );
}
