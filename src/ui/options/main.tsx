import { render } from 'preact';
import { OptionsPage } from '../../core/pages/options-view';
import './options.css';

const root = document.getElementById('app');
if (root) render(<OptionsPage />, root);
