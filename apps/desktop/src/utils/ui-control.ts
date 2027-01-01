import type { useRuntimeStore } from '../stores/runtime';

interface UiControlBridge {
  onUiControl?: (handler: (req: { requestId: string; action: string; payload?: Record<string, unknown> }) => void) => void;
  sendUiControlResult?: (requestId: string, result: unknown) => void;
}

export function attachUiControlBridge(store: ReturnType<typeof useRuntimeStore>): void {
  const api = (window as unknown as { agentIdeaBridge?: UiControlBridge }).agentIdeaBridge;
  if (!api?.onUiControl || !api.sendUiControlResult) return;

  api.onUiControl(async (req) => {
    const reply = (result: unknown) => {
      try {
        api.sendUiControlResult!(req.requestId, JSON.parse(JSON.stringify(result)));
      } catch (err) {
        api.sendUiControlResult!(req.requestId, {
          ok: false,
          error: err instanceof Error ? err.message : 'SERIALIZE_ERROR',
        });
      }
    };
    const p = req.payload ?? {};

    try {
      switch (req.action) {
        case 'GET_STATE': {
          const cur = store.currentProject;
          reply({
            ok: true,
            data: {
              apiKeyConfigured: store.apiKeyConfigured,
              providers: { ...store.providers },
              providerMode: store.providerMode,
              storageKind: store.storageKind,
              selectedModel: store.selectedModel,
              locale: store.locale,
              workspaceViewMode: store.workspaceViewMode,
              advancedDeckTab: store.advancedDeckTab,
              appReportLanguage: store.appReportLanguage,
              appThinkInEnglish: store.appThinkInEnglish,
              effectiveReportLanguage: store.effectiveReportLanguage,
              effectiveThinkInEnglish: store.effectiveThinkInEnglish,
              memorySummaryCounts: store.memorySummary.countsByKind ?? {},
              lastPushSeq: store.lastPushSeq,
              livePushConnected: store.livePushConnected,
              lastPushReason: store.lastPushReason,
              catalogFromLiveApi: store.catalogFromLiveApi,
              catalogCount: store.modelCatalog.length,
              sampleModels: store.modelCatalog.slice(0, 10).map((m) => m.id),
              appExecutionMode: store.appExecutionMode,
              appSandboxBackend: store.appSandboxConfig.backend,
              globalSettingsVisible: store.globalSettingsVisible,
              projectSettingsVisible: store.projectSettingsVisible,
              activeProjectId: store.activeProjectId,
              projects: store.projectList.map((pr) => ({
                projectId: pr.projectId,
                name: pr.name,
                folderPath: pr.folderPath,
                sourceKind: pr.sourceKind,
                executionMode: pr.executionMode,
              })),
              currentProject: cur
                ? {
                    projectId: cur.projectId,
                    name: cur.name,
                    folderPath: cur.folderPath,
                    executionMode: cur.executionMode,
                    stopped: cur.stopped,
                    safetyEpoch: cur.safetyEpoch,
                    messages: cur.messages,
                    sessions: cur.sessions.map((s) => ({
                      sessionId: s.sessionId,
                      role: s.role,
                      state: s.state,
                      archived: s.archived,
                      modelId: s.modelId,
                      eventsCount: s.events.length,
                      lastEvent: s.events[s.events.length - 1],
                    })),
                    checklists: cur.checklists,
                    milestones: cur.milestones,
                    pipelineRunning: store.pipelineRunning,
                    deliverableVerificationsCount: cur.deliverableVerifications.length,
                    mdiGroups: cur.mdiGroups,
                    settingsOverride: cur.settingsOverride,
                  }
                : null,
              sandboxCapabilities: store.sandboxCapabilities,
              emulatorCapabilities: store.emulatorCapabilities,
            },
          });
          return;
        }
        case 'OPEN_PROJECT': {
          await store.openProjectFolder(String(p.name ?? ''), String(p.folderPath ?? ''));
          reply({ ok: !store.projectError, error: store.projectError || undefined, activeProjectId: store.activeProjectId });
          return;
        }
        case 'SELECT_PROJECT': {
          await store.selectProject(String(p.projectId ?? ''));
          reply({ ok: true, activeProjectId: store.activeProjectId });
          return;
        }
        case 'SEND_CHAT': {
          await store.sendPrompt(String(p.text ?? ''));
          const msgs = store.currentProject?.messages ?? [];
          reply({ ok: true, lastMessage: msgs[msgs.length - 1] ?? null, totalMessages: msgs.length });
          return;
        }
        case 'OPEN_SETTINGS': {
          if (p.scope === 'project') {
            store.globalSettingsVisible = false;
            store.projectSettingsVisible = true;
          } else {
            store.projectSettingsVisible = false;
            store.globalSettingsVisible = true;
          }
          reply({ ok: true });
          return;
        }
        case 'CLOSE_SETTINGS': {
          store.globalSettingsVisible = false;
          store.projectSettingsVisible = false;
          reply({ ok: true });
          return;
        }
        case 'SET_APP_MODEL': {
          await store.setAppDefaultModel(String(p.modelId ?? ''));
          reply({ ok: true, selectedModel: store.selectedModel });
          return;
        }
        case 'SET_LOCALE': {
          const next = p.locale === 'ko' ? 'ko' : 'en';
          await store.setLocale(next);
          reply({ ok: true, locale: store.locale });
          return;
        }
        case 'SET_VIEW_MODE': {
          const rawMode = String(p.mode ?? '');
          if (rawMode !== 'simple' && rawMode !== 'advanced' && rawMode !== 'deep') {
            reply({ ok: false, error: `INVALID_VIEW_MODE:${rawMode}` });
            return;
          }
          await store.setWorkspaceViewMode(rawMode);
          reply({ ok: true, workspaceViewMode: store.workspaceViewMode });
          return;
        }
        case 'SET_ADVANCED_TAB': {
          const rawTab = String(p.tab ?? '');
          if (
            rawTab !== 'watch' &&
            rawTab !== 'pipeline' &&
            rawTab !== 'memory' &&
            rawTab !== 'inspector' &&
            rawTab !== 'observer' &&
            rawTab !== 'capabilities' &&
            rawTab !== 'preview' &&
            rawTab !== 'detail'
          ) {
            reply({ ok: false, error: `INVALID_ADVANCED_TAB:${rawTab}` });
            return;
          }
          store.setAdvancedDeckTab(rawTab);
          reply({ ok: true, advancedDeckTab: store.advancedDeckTab });
          return;
        }
        case 'SET_LANGUAGE_POLICY': {
          if (p.scope === 'project') {
            await store.setProjectLanguagePolicyOverride({
              reportLanguage: p.reportLanguage as 'auto' | 'en' | 'ko' | 'ja' | 'zh' | null | undefined,
              thinkInEnglish: p.thinkInEnglish as boolean | null | undefined,
            });
          } else {
            await store.setAppLanguagePolicy({
              reportLanguage: p.reportLanguage as 'auto' | 'en' | 'ko' | 'ja' | 'zh' | undefined,
              thinkInEnglish: p.thinkInEnglish as boolean | undefined,
            });
          }
          reply({
            ok: true,
            appReportLanguage: store.appReportLanguage,
            appThinkInEnglish: store.appThinkInEnglish,
            effectiveReportLanguage: store.effectiveReportLanguage,
            effectiveThinkInEnglish: store.effectiveThinkInEnglish,
          });
          return;
        }
        case 'REFRESH_CATALOG': {
          await store.refreshModelCatalog(true);
          reply({ ok: true, catalogFromLiveApi: store.catalogFromLiveApi, count: store.modelCatalog.length });
          return;
        }
        case 'SET_PROJECT_EXECUTION_MODE': {
          await store.setProjectExecutionMode((p.mode as 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION' | null) ?? null);
          reply({ ok: true, executionMode: store.currentProject?.executionMode });
          return;
        }
        case 'OPEN_TAB': {
          store.openMdiTab(p.kind as 'chat' | 'observer' | 'pipeline' | 'watch' | 'memory' | 'detail' | 'capabilities' | 'settings' | 'inspector' | 'preview', String(p.title ?? 'Tab'));
          reply({ ok: true });
          return;
        }
        case 'LIST_DELIVERABLES': {
          const d = await store.refreshDeliverables();
          reply({
            ok: Boolean(d),
            discovery: d,
            verificationsCount: store.currentProject?.deliverableVerifications.length ?? 0,
          });
          return;
        }
        case 'VERIFY_DELIVERABLE': {
          const res = await store.verifyDeliverable({
            profile: p.profile ? (String(p.profile) as 'web' | 'cli' | 'api-service' | 'library' | 'desktop-gui' | 'firmware-os' | 'data-ml' | 'docs-assets') : undefined,
            entryPath: p.entryPath ? String(p.entryPath) : undefined,
            buildCommand: p.buildCommand ? String(p.buildCommand) : undefined,
            lintCommand: p.lintCommand ? String(p.lintCommand) : undefined,
            testCommand: p.testCommand ? String(p.testCommand) : undefined,
            runTests: typeof p.runTests === 'boolean' ? p.runTests : true,
            captureScreenshot: typeof p.captureScreenshot === 'boolean' ? p.captureScreenshot : true,
            assertions: Array.isArray(p.assertions) ? (p.assertions as Array<{ label?: string; selector?: string; click?: boolean; expectExists?: boolean; expectText?: string }>) : undefined,
            artifactChecks: Array.isArray(p.artifactChecks) ? p.artifactChecks : undefined,
            cliChecks: Array.isArray(p.cliChecks) ? p.cliChecks : undefined,
            serviceCheck: p.serviceCheck && typeof p.serviceCheck === 'object' ? (p.serviceCheck as Record<string, unknown>) : undefined,
            emulatorCheck: p.emulatorCheck && typeof p.emulatorCheck === 'object' ? (p.emulatorCheck as Record<string, unknown>) : undefined,
          });
          reply({
            ok: Boolean(res),
            result: res
              ? {
                  ...res,
                  screenshotDataUrl: res.screenshotDataUrl ? `[data-url:${res.screenshotDataUrl.length}]` : undefined,
                }
              : null,
          });
          return;
        }
        case 'OPEN_PREVIEW': {
          store.openDeliverablePreview(p.entryPath ? String(p.entryPath) : undefined);
          reply({ ok: true, previewEntryPath: store.previewEntryPath, workspaceViewMode: store.workspaceViewMode, advancedDeckTab: store.advancedDeckTab });
          return;
        }
        case 'LIST_METHODOLOGIES': {
          await store.refreshMethodologies();
          reply({
            ok: true,
            methodologies: store.methodologiesCatalog.map((m) => ({
              id: m.id,
              title: m.title,
              scope: m.scope,
              isBuiltin: m.isBuiltin,
              overridesApp: m.overridesApp,
              enabled: m.enabled,
              policySource: m.policySource,
              filesCount: m.files.length,
              linksCount: m.links.length,
              files: m.files.map((f) => f.relPath),
            })),
          });
          return;
        }
        case 'UPSERT_METHODOLOGY': {
          await store.upsertMethodology({
            scope: p.scope === 'project' ? 'project' : 'app',
            name: String(p.name ?? ''),
            title: p.title ? String(p.title) : undefined,
            description: String(p.description ?? ''),
            tags: Array.isArray(p.tags) ? p.tags.map(String) : undefined,
            recommendedRoles: Array.isArray(p.recommendedRoles) ? p.recommendedRoles.map(String) : undefined,
            body: String(p.body ?? ''),
            linkedFiles: Array.isArray(p.linkedFiles)
              ? (p.linkedFiles as Array<{ relPath: string; content: string }>)
              : undefined,
          });
          reply({ ok: true, count: store.methodologiesCatalog.length });
          return;
        }
        case 'READ_METHODOLOGY_FILE': {
          const doc = await store.readMethodologyFile(
            String(p.methodologyId ?? ''),
            p.relPath ? String(p.relPath) : 'METHODOLOGY.md',
          );
          reply({ ok: Boolean(doc), doc });
          return;
        }
        case 'SET_METHODOLOGY_POLICY': {
          if (p.scope === 'project') {
            await store.setProjectMethodologyOverride(
              String(p.methodologyId ?? ''),
              p.enabled === null ? null : Boolean(p.enabled),
            );
          } else {
            await store.setAppMethodologyEnabled(String(p.methodologyId ?? ''), Boolean(p.enabled));
          }
          reply({ ok: true });
          return;
        }
        case 'REMOVE_METHODOLOGY': {
          await store.removeMethodology(
            p.scope === 'project' ? 'project' : 'app',
            String(p.methodologyId ?? ''),
          );
          reply({ ok: true });
          return;
        }
        case 'INJECT_DEMO_WIDGET': {
          const cur = store.currentProject;
          if (!cur) {
            reply({ ok: false, error: 'NO_ACTIVE_PROJECT' });
            return;
          }
          const widgets = Array.isArray(p.widgets) ? p.widgets : [];
          cur.messages.push({
            id: `demo-w-${Date.now()}`,
            role: 'report',
            reportKind: 'PROGRESS',
            text: String(p.text ?? 'Interactive widget preview:'),
            uiWidgets: widgets as never[],
            timestamp: Date.now(),
          });
          reply({ ok: true, totalMessages: cur.messages.length });
          return;
        }
        case 'OPEN_DETAIL': {
          const dk = String(p.detailKind ?? '');
          if (dk === 'checklist') {
            store.openChecklistDetail(String(p.entityId ?? ''));
          } else if (dk === 'milestone') {
            store.openMilestoneDetail(String(p.entityId ?? ''));
          } else if (dk === 'activity') {
            store.openActivityDetail(String(p.sessionId ?? ''), Number(p.eventSeq ?? 0), p.title ? String(p.title) : undefined);
          } else {
            reply({ ok: false, error: `UNKNOWN_DETAIL_KIND:${dk}` });
            return;
          }
          reply({ ok: true });
          return;
        }
        case 'INSPECTOR_CHAT': {
          await store.sendInspectorChat(String(p.text ?? ''), p.modelId ? String(p.modelId) : undefined);
          reply({
            ok: true,
            messagesCount: store.inspectorSession.messages.length,
            lastMessage: store.inspectorSession.messages[store.inspectorSession.messages.length - 1] ?? null,
            meta: store.inspectorSession.meta,
            health: store.inspectorSession.health,
          });
          return;
        }
        case 'INSPECTOR_FORWARD': {
          const esc = await store.forwardInspectorToCoordinator({
            title: String(p.title ?? 'Inspector Diagnostic Note'),
            summary: String(p.summary ?? ''),
            suggestedActions: Array.isArray(p.suggestedActions) ? p.suggestedActions.map(String) : [],
            relatedIds: Array.isArray(p.relatedIds) ? p.relatedIds.map(String) : [],
            wakeCoordinator: Boolean(p.wakeCoordinator),
          });
          reply({ ok: Boolean(esc), escalation: esc, escalationsCount: store.inspectorSession.escalations.length });
          return;
        }
        case 'SELECT_OBSERVER_SESSION': {
          store.selectedObserverSessionId = String(p.sessionId ?? '');
          reply({ ok: true, selectedObserverSessionId: store.selectedObserverSessionId });
          return;
        }
        case 'REASSIGN_DEFAULT_MODELS': {
          const sessions = await store.reassignSessionDefaultModels(Boolean(p.includeExplicitOverrides));
          reply({
            ok: Boolean(sessions),
            sessions: (sessions ?? []).map((s) => ({
              sessionId: s.sessionId,
              role: s.role,
              modelId: s.modelId,
              modelSource: s.modelSource,
            })),
          });
          return;
        }
        case 'COMPACT_SESSION': {
          const result = await store.compactSession(String(p.sessionId ?? ''));
          reply({ ok: Boolean(result), result });
          return;
        }
        case 'STOP': {
          await store.triggerDirectStop();
          reply({ ok: true, stopped: store.currentProject?.stopped, safetyEpoch: store.currentProject?.safetyEpoch });
          return;
        }
        case 'RESUME': {
          await store.triggerResume();
          reply({ ok: true, stopped: store.currentProject?.stopped });
          return;
        }
        case 'SYNC_WORKSPACE': {
          await store.syncWorkspaceToSource();
          reply({ ok: true, syncedCount: store.syncNotice });
          return;
        }
        case 'QUERY_DOM': {
          const sel = String(p.selector ?? '');
          const nodes = sel ? Array.from(document.querySelectorAll(sel)) : [];
          reply({
            ok: true,
            count: nodes.length,
            texts: nodes.slice(0, 10).map((n) => (n.textContent ?? '').trim()),
          });
          return;
        }
        default:
          reply({ ok: false, error: `UNKNOWN_UI_ACTION:${req.action}` });
      }
    } catch (err) {
      reply({ ok: false, error: err instanceof Error ? err.message : 'UI_CONTROL_ERROR' });
    }
  });
}
