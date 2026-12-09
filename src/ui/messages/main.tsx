import { render } from 'preact';
import { MessagesPage } from './page';
import './messages.css';

const root = document.getElementById('app');
if (root) render(<MessagesPage />, root);
