import { createProcessor } from '@mdx-js/mdx';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmTable } from 'micromark-extension-gfm-table';

function remarkTables() {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(gfmTable());
  (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown());
}

const processor = createProcessor({ format: 'md', remarkPlugins: [remarkTables] });

export const parseMarkdown = (text) => processor.parse(text);
