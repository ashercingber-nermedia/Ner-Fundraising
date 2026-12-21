import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@/App.jsx'
import '@/index.css'
import '@/heritage.css'
import '@/marble.css'
import { watchForUpdates } from '@/lib/update-check'

ReactDOM.createRoot(document.getElementById('root')).render(<App />)
watchForUpdates()
