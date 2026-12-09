/** Bulk export screen: platform switcher, job progress, and Chats / Projects tabs. */
import { useEffect, useState } from 'preact/hooks';
import { t } from '../../shared/i18n';
import { PLATFORM_LABEL, type Platform } from '../../shared/platform';
import { ChatsTab } from './export-chats-tab';
import { JobProgressCard } from './export-progress';
import { ProjectsTab } from './export-projects-tab';
import { useJob, usePlatformAccess, useSettings } from './hooks';
import { AccessRequest } from './widgets';

const EXPORT_PLATFORMS: readonly Platform[] = ['claude', 'gemini', 'grok', 'chatgpt', 'deepseek'];

type TabKind = 'chats' | 'projects';

function readInitialQuery(): { platform: Platform; tab: TabKind } {
  const params = new URLSearchParams(window.location.search);
  const rawPlatform = params.get('platform') ?? '';
  const platform = (EXPORT_PLATFORMS as readonly string[]).includes(rawPlatform)
    ? (rawPlatform as Platform)
    : 'claude';
  const tab: TabKind = params.get('tab') === 'projects' ? 'projects' : 'chats';
  return { platform, tab };
}

function updatePlatformInUrl(platform: Platform): void {
  const params = new URLSearchParams(window.location.search);
  if (platform === 'claude') {
    params.delete('platform');
  } else {
    params.set('platform', platform);
  }
  const query = params.toString();
  const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;
  history.replaceState(null, '', nextUrl);
}

export function ExportPage() {
  const [initial] = useState(readInitialQuery);
  const [platform, setPlatform] = useState<Platform>(initial.platform);
  const [tab, setTab] = useState<TabKind>(initial.tab);
  const [hiddenJobId, setHiddenJobId] = useState<string | null>(null);

  const [settings, updateSettings] = useSettings();
  const job = useJob();
  const access = usePlatformAccess(platform);

  const title = t('exportTitle', PLATFORM_LABEL[platform]);

  useEffect(() => {
    document.title = title;
  }, [title]);

  const hasProjectsTab = platform !== 'deepseek';
  const activeTab: TabKind = hasProjectsTab ? tab : 'chats';
  const showJob = Boolean(job && job.id !== hiddenJobId);

  const handleSelectPlatform = (next: Platform): void => {
    if (next === platform) return;
    updatePlatformInUrl(next);
    setPlatform(next);
  };

  return (
    <main>
      <div class="platforms" role="tablist" aria-label={t('exportPlatform')}>
        {EXPORT_PLATFORMS.map((item) => {
          const active = item === platform;
          return (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={active ? 'true' : 'false'}
              class={active ? 'active' : undefined}
              onClick={() => handleSelectPlatform(item)}
            >
              {PLATFORM_LABEL[item]}
            </button>
          );
        })}
      </div>

      <h1>{title}</h1>
      <p class="muted">{t('exportIntro')}</p>

      {showJob && job && <JobProgressCard job={job} onHide={() => setHiddenJobId(job.id)} />}

      <div class="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chats' ? 'true' : 'false'}
          class={activeTab === 'chats' ? 'active' : undefined}
          onClick={() => setTab('chats')}
        >
          {t('exportTabChats')}
        </button>
        {hasProjectsTab && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'projects' ? 'true' : 'false'}
            class={activeTab === 'projects' ? 'active' : undefined}
            onClick={() => setTab('projects')}
          >
            {t(platform === 'gemini' ? 'exportTabNotebooks' : 'exportTabProjects')}
          </button>
        )}
      </div>

      {access === false ? (
        <AccessRequest platform={platform} />
      ) : access === true ? (
        activeTab === 'chats' ? (
          <ChatsTab
            key={`chats:${platform}`}
            platform={platform}
            settings={settings}
            updateSettings={updateSettings}
            job={job}
            showJob={showJob}
            onJobStarted={() => setHiddenJobId(null)}
          />
        ) : (
          <ProjectsTab
            key={`projects:${platform}`}
            platform={platform}
            settings={settings}
            updateSettings={updateSettings}
            job={job}
            showJob={showJob}
            onJobStarted={() => setHiddenJobId(null)}
          />
        )
      ) : null}
    </main>
  );
}
