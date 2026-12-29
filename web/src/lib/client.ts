import { DEMO_MODE, HttpApi, type Api } from './api'
import { createDemoApi } from '../demo/demoApi'

/**
 * One API client for the whole app. In demo mode the same interface is served from
 * local sample data; every screen labels it.
 */
export const api: Api = DEMO_MODE ? createDemoApi() : new HttpApi()
