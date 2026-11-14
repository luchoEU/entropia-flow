/** Built-in conversation layout. The desktop host connects its controls to the editing agent. */
export const CONVERSATION_LAYOUT_ID = 'entropiaflow.layout-conversation';

export function conversationSystemLayout() {
    return {
        name: 'Customization chat', author: 'Entropia Flow', lastModified: 0, purpose: 'customization-chat' as const, readonly: true,
        description: 'Chat with the layout editing agent.', resizeMode: 'reflow' as const,
        htmlTemplate: `<section class="conversation flow-panel flow-text" data-layout-conversation>
  <div class="conversation-header"><span class="conversation-drag" data-flow-drag-handle title="Drag to move" aria-label="Drag to move">⠿</span><label class="conversation-selector" style="display:flex;align-items:center;gap:.5rem">Layout <select class="flow-select" data-conversation-target aria-label="Layout"></select></label></div>
  <div class="conversation-toolbar"><button class="flow-button" data-conversation-definition disabled>Open Definition</button><button class="flow-button" data-conversation-diff hidden>Compare versions</button><button class="flow-button" data-conversation-voice hidden>Start voice</button><button class="flow-button" data-conversation-clear hidden>Clear conversation</button></div>
  <div class="conversation-toolbar" data-conversation-versions hidden><button class="flow-button" data-conversation-previous disabled>Previous version</button><span data-conversation-version role="status"></span><button class="flow-button" data-conversation-next disabled>Next version</button><span data-conversation-change-message></span></div>
  <p data-conversation-readonly hidden>Read-only. Clone this layout to edit it.</p>
  <div role="status" data-conversation-voice-status hidden></div>
  <div class="conversation-messages" data-conversation-messages aria-label="Conversation"></div>
  <form data-conversation-form hidden><textarea aria-label="Message" placeholder="Describe the layout or ask for a change…"></textarea><button class="flow-button" type="submit">Send</button></form>
</section>`,
        cssTemplate: `.conversation{box-sizing:border-box;width:100%;height:100%;min-width:300px;min-height:250px;display:flex;flex-direction:column;gap:.5rem;overflow:hidden}.conversation-header{display:flex;align-items:center;gap:.5rem;min-width:0}.conversation-drag{cursor:grab;color:var(--color-text-muted);padding:.2rem;line-height:1}.conversation-drag:hover{color:var(--color-text)}.conversation-drag:active{cursor:grabbing}.conversation-selector{display:flex;align-items:center;gap:.5rem;min-width:0}.conversation-selector select{min-width:0;max-width:100%}.conversation-toolbar{display:flex;flex-wrap:wrap;gap:.4rem}.conversation-messages{flex:1 1 0;min-height:60px;overflow:auto;white-space:pre-wrap;-webkit-user-select:text;user-select:text}.conversation-message{padding:.5rem;margin:.4rem 0;background:var(--color-surface);border:1px solid var(--color-border);border-radius:.3rem;overflow-wrap:anywhere}.conversation-message strong{display:block}.conversation form{display:flex;gap:.5rem}.conversation textarea{flex:1;min-width:0;min-height:60px;color:var(--color-text);background:var(--color-surface);border:1px solid var(--color-border);font:inherit;-webkit-user-select:text;user-select:text}.conversation [hidden]{display:none!important}`,
    };
}
