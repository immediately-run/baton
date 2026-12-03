import { createProcessor } from '@mdx-js/mdx';
import remarkGfm from 'remark-gfm';

const processor = createProcessor({ format: 'md', remarkPlugins: [remarkGfm] });

export const parseMarkdown = (text) => processor.parse(text);
