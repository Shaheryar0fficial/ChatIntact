import { render } from 'preact';
import { SearchPage } from './page';
import './search.css';

const root = document.getElementById('app');
if (root) render(<SearchPage />, root);
