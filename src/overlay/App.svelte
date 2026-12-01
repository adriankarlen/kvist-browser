<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import CompletionMenu from "../shared/completion/CompletionMenu.svelte";
  import { NO_REACH, shadowReach } from "../shared/completion/shadow-reach";
  import type { CompletionCandidate } from "../shared/schema/completion";
  import { Msg } from "./overlay.program";
  import { overlay } from "./store.svelte";

  /**
   * Report the unrounded height and the shadow's reach, so main need not
   * model row styles. Called again with each new theme: a new shadow resizes
   * nothing, so the observer alone would miss it.
   */
  const reportSize =
    (_theme: number): Attachment<HTMLElement> =>
    (node) => {
      const report = (): void => {
        const list = node.firstElementChild;
        const reach = list === null ? NO_REACH : shadowReach(getComputedStyle(list).boxShadow);
        const height = node.getBoundingClientRect().height;

        overlay.dispatch(Msg.cases.ListMeasured.make({ height, reach }));
      };

      const observer = new ResizeObserver(report);
      observer.observe(node);
      report();

      return () => observer.disconnect();
    };

  function pressMargin(event: PointerEvent): void {
    if (event.target instanceof Element && event.target.closest(".kv-completion") !== null) return;
    overlay.dispatch(Msg.cases.MarginPressed.make({}));
  }

  function accept(candidate: CompletionCandidate): void {
    overlay.dispatch(Msg.cases.RowClicked.make({ candidate }));
  }

  const state = $derived(overlay.model.state);
  const inset = $derived(overlay.model.inset);
  const theme = $derived(overlay.model.theme);
</script>

<svelte:window onpointerdown={pressMargin} />

<div
  class="kv-completion-slot"
  {@attach reportSize(theme)}
  style:left="{inset?.left ?? 0}px"
  style:top={inset?.edge === "bottom" ? null : `${inset?.offset ?? 0}px`}
  style:bottom={inset?.edge === "bottom" ? `${inset.offset}px` : null}
  style:width={inset === null ? null : `${inset.width}px`}
>
  {#if state}
    <CompletionMenu
      candidates={state.candidates}
      index={state.index}
      grow={state.grow}
      onaccept={accept}
    />
  {/if}
</div>
