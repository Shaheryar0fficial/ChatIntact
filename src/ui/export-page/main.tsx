import { render } from 'preact';
import { ExportPage } from './page';
import './export.css';

const root = document.getElementById('app');
if (root) render(<ExportPage />, root);
