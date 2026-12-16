<script lang="ts">
	import { goto } from '$app/navigation';
	import { page as appPage } from '$app/state';
	import * as Pagination from '$lib/components/ui/pagination';

	/**
	 * Page numbers under a statistics table; the page lives in the URL
	 * (`?page=`), so the route's load serves it and links stay shareable.
	 * Renders nothing when everything fits on one page. `noScroll` keeps the scroll
	 * position (a table further down a page).
	 */
	let {
		total,
		perPage,
		page,
		noScroll = false,
		param = 'page'
	}: {
		total: number;
		perPage: number;
		page: number;
		noScroll?: boolean;
		/** Query parameter of this table, for a page with several. */
		param?: string;
	} = $props();

	function go(next: number) {
		const url = new URL(appPage.url);
		if (next <= 1) url.searchParams.delete(param);
		else url.searchParams.set(param, String(next));
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- same route, new query
		void goto(url, { keepFocus: true, noScroll });
	}
</script>

{#if total > perPage}
	<Pagination.Root count={total} {perPage} {page} onPageChange={go}>
		{#snippet children({ pages, currentPage })}
			<Pagination.Content>
				<Pagination.Item><Pagination.Previous /></Pagination.Item>
				{#each pages as p (p.key)}
					{#if p.type === 'ellipsis'}
						<Pagination.Item><Pagination.Ellipsis /></Pagination.Item>
					{:else}
						<Pagination.Item>
							<Pagination.Link page={p} isActive={currentPage === p.value}
								>{p.value}</Pagination.Link
							>
						</Pagination.Item>
					{/if}
				{/each}
				<Pagination.Item><Pagination.Next /></Pagination.Item>
			</Pagination.Content>
		{/snippet}
	</Pagination.Root>
{/if}
