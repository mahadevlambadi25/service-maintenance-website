(() => {
  'use strict';

  const isPreview = document.body.dataset.isPreview === '1';

  function getConsentState() {
    return document.body.dataset.consent || 'undecided';
  }

  function hasAnalyticsConsent() {
    return !isPreview && getConsentState() === 'analytics_accepted';
  }

  // Capture acquisition UTMs once in sessionStorage (never overwritten by on-site campaign clicks!)
  const UTM_ALLOWLIST = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  try {
    const params = new URLSearchParams(window.location.search);
    const existing = JSON.parse(sessionStorage.getItem('sm_acq_utms') || '{}');
    let changed = false;
    for (const k of UTM_ALLOWLIST) {
      const val = params.get(k);
      if (val && !existing[k]) {
        existing[k] = val.trim().slice(0, 80).toLowerCase();
        changed = true;
      }
    }
    if (!sessionStorage.getItem('sm_first_landing')) {
      sessionStorage.setItem('sm_first_landing', window.location.pathname);
    }
    if (changed) {
      sessionStorage.setItem('sm_acq_utms', JSON.stringify(existing));
    }
  } catch {}

  function getAcquisitionUtms() {
    try {
      return JSON.parse(sessionStorage.getItem('sm_acq_utms') || '{}');
    } catch {
      return {};
    }
  }

  function sendAnalytics(eventName, extra = {}) {
    if (isPreview) return;
    if (!hasAnalyticsConsent() && eventName !== 'download_capabilities') return;
    const utms = getAcquisitionUtms();
    const payload = {
      event_name: eventName,
      page_type: document.body.dataset.pageType || 'public',
      consent_mode: getConsentState(),
      acquisition_utm_source: utms.utm_source || null,
      acquisition_utm_medium: utms.utm_medium || null,
      acquisition_utm_campaign: utms.utm_campaign || null,
      acquisition_utm_content: utms.utm_content || null,
      ...extra,
    };
    fetch('/api/analytics/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }

  // Mobile Menu Toggle
  const navToggle = document.getElementById('nav-toggle');
  const primaryNav = document.getElementById('primary-navigation');
  if (navToggle && primaryNav) {
    navToggle.addEventListener('click', () => {
      const expanded = navToggle.getAttribute('aria-expanded') === 'true';
      navToggle.setAttribute('aria-expanded', String(!expanded));
      primaryNav.classList.toggle('is-open', !expanded);
    });
  }

  // Collapsible mobile submenus (e.g. Services mega-menu). Without JS the links stay visible.
  document.querySelectorAll('.nav-item-dropdown--collapsible').forEach((item) => {
    const toggle = item.querySelector('.nav-sub-toggle');
    if (!toggle) return;
    item.classList.add('is-collapsible');
    toggle.hidden = false;
    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      item.classList.toggle('is-expanded', !expanded);
    });
  });

  // Consent Banner & Dialog (with closedby fallback per modern-web-guidance)
  const consentBanner = document.getElementById('consent-banner');
  const consentDialog = document.getElementById('consent-dialog');
  const openConsentBtn = document.getElementById('open-consent-dialog');
  const customizeBtn = document.getElementById('consent-customize-btn');
  const consentCloseBtn = document.getElementById('consent-close-btn');
  const consentForm = document.getElementById('consent-dialog-form');
  const analyticsToggle = document.getElementById('consent-analytics');

  async function saveConsent(choice) {
    document.body.dataset.consent = choice;
    if (consentBanner) consentBanner.remove();
    if (analyticsToggle) analyticsToggle.checked = choice === 'analytics_accepted';
    await fetch('/api/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ consent: choice }),
    }).catch(() => {});
  }

  document.querySelectorAll('[data-consent-action]').forEach((btn) => {
    btn.addEventListener('click', () => saveConsent(btn.dataset.consentAction));
  });

  [openConsentBtn, customizeBtn].forEach((btn) => {
    if (btn && consentDialog) {
      btn.addEventListener('click', () => consentDialog.showModal());
    }
  });

  if (consentCloseBtn && consentDialog) {
    consentCloseBtn.addEventListener('click', () => consentDialog.close());
  }

  if (consentForm && consentDialog) {
    consentForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const accepted = analyticsToggle?.checked ? 'analytics_accepted' : 'essential_only';
      await saveConsent(accepted);
      consentDialog.close();
    });
  }

  if (consentDialog && !('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = consentDialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    consentDialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e); });
    consentDialog.addEventListener('pointerup', (e) => { if (pressedOutside && isOutside(e)) consentDialog.close(); });
  }

  // Click tracking for phone, email, capabilities PDF
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-track]');
    if (link) {
      sendAnalytics(link.dataset.track);
    }
    const campCta = e.target.closest('[data-campaign-cta]');
    if (campCta) {
      const container = campCta.closest('[data-campaign-id]');
      if (container) {
        try {
          sessionStorage.setItem('sm_last_onsite_campaign', JSON.stringify({
            on_site_campaign_id: container.dataset.campaignId,
            placement_id: container.dataset.placementId,
            content_revision: Number(container.dataset.revision || 1),
          }));
        } catch {}
        sendAnalytics('campaign_click', {
          on_site_campaign_id: container.dataset.campaignId,
          placement_id: container.dataset.placementId,
          content_revision: Number(container.dataset.revision || 1),
        });
      }
    }
  });

  // Page-specific view events
  const svcEl = document.querySelector('[data-service-id]');
  if (svcEl) sendAnalytics('view_service', { service_id: svcEl.dataset.serviceId });
  const projEl = document.querySelector('[data-project-id]');
  if (projEl) sendAnalytics('view_project', { project_id: projEl.dataset.projectId });
  const jobEl = document.querySelector('[data-job-id]');
  if (jobEl) sendAnalytics('view_job', { job_id: jobEl.dataset.jobId });

  // PRD 18.04: campaign_view fires when >= 50% visible for 1 continuous second while page is visible
  const observedCampaigns = new Set();
  document.querySelectorAll('[data-campaign-id]').forEach((el) => {
    if (!('IntersectionObserver' in window)) return;
    let timer = null;
    const obs = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5 && document.visibilityState === 'visible') {
          if (!timer && !observedCampaigns.has(el.dataset.campaignId)) {
            timer = setTimeout(() => {
              if (document.visibilityState === 'visible' && !observedCampaigns.has(el.dataset.campaignId)) {
                observedCampaigns.add(el.dataset.campaignId);
                sendAnalytics('campaign_view', {
                  on_site_campaign_id: el.dataset.campaignId,
                  placement_id: el.dataset.placementId,
                  content_revision: Number(el.dataset.revision || 1),
                });
              }
            }, 1000);
          }
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      }
    }, { threshold: 0.5 });
    obs.observe(el);
  });

  // =====================================================================
  // Form Enhancement: ARIA Sync + Validation + Conditional + Idempotency
  // =====================================================================
  const announcer = document.getElementById('live-announcer');
  let announceTimer;
  const flagged = new WeakSet();
  const announced = new WeakSet();

  function linkError(el, shown) {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  }

  function syncAria(el, announce = false) {
    if (!el.matches?.('input, select, textarea')) return;
    const invalid = el.matches(':user-invalid') || el.classList.contains('user-invalid-fallback');
    if (invalid) {
      if (announce && !announced.has(el) && announcer) {
        const errNode = document.getElementById(el.dataset.error);
        if (errNode) {
          clearTimeout(announceTimer);
          announceTimer = setTimeout(() => {
            announcer.textContent = errNode.textContent.trim();
          }, 300);
        }
        announced.add(el);
      }
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flagged.add(el);
    } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flagged.delete(el);
      announced.delete(el);
    }
  }

  document.querySelectorAll('input, select, textarea').forEach((el) => syncAria(el));
  document.addEventListener('blur', (e) => syncAria(e.target, true), true);
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute('aria-invalid')) {
      e.target.classList.remove('user-invalid-fallback');
      syncAria(e.target);
    }
  });
  document.addEventListener('change', (e) => syncAria(e.target, true), true);

  // Manage forms (#proposal-form, #service-request-form, #job-apply-form)
  const activeForm = document.querySelector('form[data-form-type]');
  if (activeForm) {
    const formType = activeForm.dataset.formType;
    const idempInput = activeForm.querySelector('#idempotency_key');
    if (idempInput && !idempInput.value) {
      idempInput.value = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }

    let formStarted = false;
    activeForm.addEventListener('input', () => {
      if (!formStarted) {
        formStarted = true;
        sendAnalytics(formType === 'application' ? 'application_start' : 'form_start', { form_id: formType });
      }
    }, { once: true });

    // Conditional toggles for preferred contact method
    const emailInput = activeForm.querySelector('input[name="email"]');
    const phoneInput = activeForm.querySelector('input[name="telephone"]');
    const updateContactRequired = () => {
      const checked = activeForm.querySelector('input[name="preferred_contact_method"]:checked');
      if (!checked || !emailInput || !phoneInput) return;
      if (checked.value === 'email') {
        emailInput.required = true;
        phoneInput.required = false;
      } else {
        emailInput.required = false;
        phoneInput.required = true;
      }
    };
    activeForm.querySelectorAll('input[name="preferred_contact_method"]').forEach((r) => {
      r.addEventListener('change', updateContactRequired);
    });
    updateContactRequired();

    // Proposal conditional panels
    const serviceSel = activeForm.querySelector('#service_needed');
    const tiPanel = document.getElementById('ti-conditional-fields');
    const rcPanel = document.getElementById('recurring-conditional-fields');
    const multiCb = document.getElementById('multiple_properties');
    const multiPanel = document.getElementById('multi-prop-fields');
    const timingSel = document.getElementById('desired_timing');
    const tsNote = document.getElementById('time-sensitive-note');

    const updateConditionals = () => {
      if (serviceSel && tiPanel && rcPanel) {
        const v = serviceSel.value;
        tiPanel.hidden = !(v === 'tenant-improvements' || v === 'tenant-move-outs');
        rcPanel.hidden = !(v === 'day-porter' || v === 'recurring-property-care');
      }
      if (multiCb && multiPanel) {
        multiPanel.hidden = !multiCb.checked;
      }
      if (timingSel && tsNote) {
        tsNote.hidden = timingSel.value !== 'time-sensitive';
      }
    };
    serviceSel?.addEventListener('change', updateConditionals);
    multiCb?.addEventListener('change', updateConditionals);
    timingSel?.addEventListener('change', updateConditionals);
    updateConditionals();

    // 3-step Proposal Form wizard controller (progressive enhancement)
    const proposalSteps = Array.from(activeForm.querySelectorAll('.proposal-step[data-step]'));
    const stepperItems = Array.from(document.querySelectorAll('#proposal-stepper [data-step-indicator]'));
    let currentStep = 1;

    const addDlRow = (dl, label, value) => {
      if (!dl) return;
      const wrap = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value || 'Not provided';
      wrap.appendChild(dt);
      wrap.appendChild(dd);
      dl.appendChild(wrap);
    };

    const renderProposalReview = () => {
      if (proposalSteps.length === 0) return;
      const contactDl = document.getElementById('review-contact-dl');
      const propDl = document.getElementById('review-property-dl');
      const condGroup = document.getElementById('review-conditional-group');
      const condTitle = document.getElementById('review-conditional-title');
      const condDl = document.getElementById('review-conditional-dl');
      const scopeDl = document.getElementById('review-scope-dl');
      if (!contactDl || !propDl || !scopeDl) return;

      const val = (id) => (document.getElementById(id)?.value || '').trim();
      const selText = (id) => {
        const el = document.getElementById(id);
        if (!el || !el.selectedOptions?.length) return '';
        return el.value ? el.selectedOptions[0].textContent.trim() : '';
      };
      const prefMethod = activeForm.querySelector('input[name="preferred_contact_method"]:checked')?.value === 'telephone' ? 'Telephone' : 'Email';

      contactDl.innerHTML = '';
      addDlRow(contactDl, 'Name', val('name'));
      addDlRow(contactDl, 'Company / Organization', val('company'));
      addDlRow(contactDl, 'Preferred Contact', prefMethod);
      addDlRow(contactDl, 'Email Address', val('email'));
      addDlRow(contactDl, 'Telephone', val('telephone'));

      propDl.innerHTML = '';
      addDlRow(propDl, 'Service Needed', selText('service_needed'));
      addDlRow(propDl, 'Property City or ZIP', val('property_city_or_zip'));
      addDlRow(propDl, 'Property Type', selText('property_type') || 'Not specified');
      addDlRow(propDl, 'Desired Timing', selText('desired_timing') || 'Flexible');
      if (multiCb?.checked) {
        addDlRow(propDl, 'Multi-Property Portfolio', [val('site_count'), val('coverage_detail')].filter(Boolean).join(' — ') || 'Yes');
      }

      if (condGroup && condTitle && condDl) {
        condDl.innerHTML = '';
        const svc = val('service_needed');
        if (svc === 'tenant-improvements' || svc === 'tenant-move-outs') {
          const items = [
            ['Street Address', val('ti_property_address')],
            ['Space Condition', selText('ti_occupancy')],
            ['Plans Status', selText('ti_plans_available')],
            ['Bid Due Date', val('ti_bid_due_date')],
            ['Target Window', val('ti_completion_window')],
            ['Budget Band', val('project_budget') !== 'Not established' ? val('project_budget') : ''],
            ['Owner / Landlord Contact', val('ti_landlord_involvement')],
          ].filter(([, v]) => Boolean(v));
          if (items.length > 0) {
            condTitle.textContent = 'Tenant Improvement / RFP Details';
            items.forEach(([k, v]) => addDlRow(condDl, k, v));
            condGroup.hidden = false;
          } else {
            condGroup.hidden = true;
          }
        } else if (svc === 'day-porter' || svc === 'recurring-property-care') {
          const items = [
            ['Desired Frequency', val('rc_frequency')],
            ['Site Size / Buildings', val('rc_site_size')],
            ['Current Arrangement', val('rc_current_arrangement')],
          ].filter(([, v]) => Boolean(v));
          if (items.length > 0) {
            condTitle.textContent = 'Recurring Program Details';
            items.forEach(([k, v]) => addDlRow(condDl, k, v));
            condGroup.hidden = false;
          } else {
            condGroup.hidden = true;
          }
        } else {
          condGroup.hidden = true;
        }
      }

      scopeDl.innerHTML = '';
      addDlRow(scopeDl, 'Project Description', val('description') || 'Not yet entered');
      const files = Array.from(document.getElementById('attachments')?.files || []);
      const fileSummary = files.length
        ? files.map((f) => `${f.name} (${(f.size / (1024 * 1024)).toFixed(2)} MB)`).join(', ')
        : 'No files attached';
      addDlRow(scopeDl, 'Attachments', fileSummary);
    };

    const showStep = (stepNum, { focusHeading = true } = {}) => {
      if (proposalSteps.length === 0) return;
      currentStep = stepNum;
      proposalSteps.forEach((sec) => {
        sec.hidden = Number(sec.dataset.step) !== stepNum;
      });
      stepperItems.forEach((item) => {
        const n = Number(item.dataset.stepIndicator);
        if (n < stepNum) {
          item.dataset.state = 'done';
          item.removeAttribute('aria-current');
        } else if (n === stepNum) {
          item.dataset.state = 'active';
          item.setAttribute('aria-current', 'step');
        } else {
          item.dataset.state = 'upcoming';
          item.removeAttribute('aria-current');
        }
      });
      if (stepNum === 3) renderProposalReview();
      if (focusHeading) {
        const heading = proposalSteps.find((s) => Number(s.dataset.step) === stepNum)?.querySelector('h2');
        heading?.focus({ preventScroll: false });
        document.getElementById('proposal-stepper')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };

    const validateStepFields = (stepNum) => {
      const stepEl = proposalSteps.find((s) => Number(s.dataset.step) === stepNum);
      if (!stepEl) return true;
      const summary = document.getElementById('form-error-summary');
      const errorList = document.getElementById('form-error-list');
      if (summary) summary.hidden = true;
      const invalid = [];
      for (const el of stepEl.querySelectorAll('input, select, textarea')) {
        if (!el.willValidate) continue;
        if (!el.checkValidity()) {
          el.classList.add('user-invalid-fallback');
          syncAria(el);
          invalid.push(el);
        }
      }
      if (invalid.length > 0 && summary && errorList) {
        errorList.innerHTML = '';
        for (const el of invalid) {
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.href = `#${el.id}`;
          const labelText = el.labels?.[0]?.textContent?.replace('*', '').trim() || el.name;
          a.textContent = `${labelText}: ${el.validationMessage}`;
          a.addEventListener('click', (ev) => { ev.preventDefault(); el.focus(); });
          li.appendChild(a);
          errorList.appendChild(li);
        }
        summary.hidden = false;
        summary.focus();
        return false;
      }
      return true;
    };

    if (proposalSteps.length > 0) {
      showStep(1, { focusHeading: false });
      activeForm.addEventListener('click', (ev) => {
        const nextBtn = ev.target.closest('[data-next-step]');
        if (nextBtn) {
          const targetStep = Number(nextBtn.dataset.nextStep);
          if (validateStepFields(currentStep)) {
            showStep(targetStep);
          }
          return;
        }
        const prevBtn = ev.target.closest('[data-prev-step]');
        if (prevBtn) {
          const summary = document.getElementById('form-error-summary');
          if (summary) summary.hidden = true;
          showStep(Number(prevBtn.dataset.prevStep));
          return;
        }
        const gotoBtn = ev.target.closest('[data-goto-step]');
        if (gotoBtn) {
          showStep(Number(gotoBtn.dataset.gotoStep));
        }
      });
      activeForm.addEventListener('input', () => {
        if (currentStep === 3) renderProposalReview();
      });
      activeForm.addEventListener('change', () => {
        if (currentStep === 3) renderProposalReview();
      });
    }

    // Client-side file pre-check for proposal attachments
    const attachInput = document.getElementById('attachments');
    const uploadStatus = document.getElementById('upload-status');
    if (attachInput && uploadStatus) {
      attachInput.addEventListener('change', () => {
        const files = Array.from(attachInput.files || []);
        if (files.length > 5) {
          uploadStatus.textContent = 'Maximum 5 files allowed. Please choose 5 or fewer files.';
          return;
        }
        const total = files.reduce((s, f) => s + f.size, 0);
        if (total > 25 * 1024 * 1024) {
          uploadStatus.textContent = 'Total selected files exceed 25 MB limit.';
          return;
        }
        uploadStatus.textContent = files.length ? `${files.length} file(s) ready (${(total / (1024 * 1024)).toFixed(2)} MB).` : '';
      });
    }

    // Intercept submit for durable AJAX submission with error summary & failure preservation
    activeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const summary = document.getElementById('form-error-summary');
      const errorList = document.getElementById('form-error-list');
      const serverFailBanner = document.getElementById('form-server-failure');
      const jobClosedBanner = document.getElementById('job-closed-banner');
      if (summary) summary.hidden = true;
      if (serverFailBanner) serverFailBanner.hidden = true;
      if (jobClosedBanner) jobClosedBanner.hidden = true;

      // Validate HTML constraints first
      const invalidFields = [];
      for (const el of activeForm.elements) {
        if (!el.willValidate) continue;
        if (!el.checkValidity()) {
          el.classList.add('user-invalid-fallback');
          syncAria(el);
          invalidFields.push(el);
        }
      }

      if (invalidFields.length > 0 && summary && errorList) {
        const firstStep = invalidFields[0].closest('.proposal-step[data-step]');
        if (firstStep && proposalSteps.length > 0) {
          showStep(Number(firstStep.dataset.step), { focusHeading: false });
        }
        errorList.innerHTML = '';
        for (const el of invalidFields) {
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.href = `#${el.id}`;
          const labelText = el.labels?.[0]?.textContent?.replace('*', '').trim() || el.name;
          a.textContent = `${labelText}: ${el.validationMessage}`;
          a.addEventListener('click', (ev) => { ev.preventDefault(); el.focus(); });
          li.appendChild(a);
          errorList.appendChild(li);
        }
        summary.hidden = false;
        summary.focus();
        sendAnalytics('form_error', { form_id: formType, error_code: 'client_validation' });
        return;
      }

      const submitBtn = activeForm.querySelector('button[type="submit"]');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.origText = submitBtn.textContent;
        submitBtn.textContent = 'Submitting…';
        submitBtn.classList.add('btn--loading');
        submitBtn.setAttribute('aria-busy', 'true');
      }

      try {
        const fd = new FormData(activeForm);
        const fileInputs = Array.from(activeForm.querySelectorAll('input[type="file"]'));
        const selectedFiles = fileInputs.flatMap((inp) =>
          Array.from(inp.files || []).filter((f) => f && f.size > 0).map((f) => ({ inputName: inp.name, file: f }))
        );

        if (selectedFiles.length > 0) {
          const purpose = formType === 'application' ? 'resume' : 'inquiry';
          const presignRes = await fetch('/api/uploads/presign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              purpose,
              files: selectedFiles.map((s) => ({
                name: s.file.name,
                size: s.file.size,
                type: s.file.type || 'application/octet-stream',
              })),
            }),
          });
          const presignData = await presignRes.json().catch(() => ({}));
          if (!presignRes.ok) {
            throw new Error(presignData.message || 'File upload pre-check failed.');
          }
          if (presignData.mode === 's3_presigned_put' && Array.isArray(presignData.uploads)) {
            if (uploadStatus) uploadStatus.textContent = 'Uploading file(s) securely to object storage...';
            const tokens = [];
            for (let idx = 0; idx < presignData.uploads.length; idx++) {
              const u = presignData.uploads[idx];
              const fileObj = selectedFiles[idx].file;
              const putRes = await fetch(u.url, {
                method: 'PUT',
                headers: u.headers || { 'Content-Type': fileObj.type || 'application/octet-stream' },
                body: fileObj,
              });
              if (!putRes.ok) {
                throw new Error(`Direct upload failed for ${fileObj.name} (${putRes.status}).`);
              }
              tokens.push(u.upload_token);
            }
            for (const inp of fileInputs) fd.delete(inp.name);
            if (purpose === 'resume' && tokens[0]) {
              fd.set('staged_resume_token', tokens[0]);
            } else if (tokens.length > 0) {
              fd.set('staged_uploads', JSON.stringify(tokens));
            }
          }
        }

        const utms = getAcquisitionUtms();
        fd.append('acquisition_utms_json', JSON.stringify(utms));
        fd.append('landing_page', sessionStorage.getItem('sm_first_landing') || window.location.pathname);
        fd.append('submitting_page', window.location.pathname);
        const onSite = sessionStorage.getItem('sm_last_onsite_campaign');
        if (onSite) fd.append('on_site_campaign_json', onSite);

        const res = await fetch(activeForm.action, {
          method: 'POST',
          body: fd,
          headers: { Accept: 'application/json' },
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 201 || res.status === 200) {
          window.location.assign(data.redirect_url || '/thank-you/');
          return;
        }

        if (res.status === 409 && data.code === 'job_closed') {
          if (jobClosedBanner) {
            jobClosedBanner.hidden = false;
            jobClosedBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          return;
        }

        if (res.status === 422 && data.errors && summary && errorList) {
          let firstTargetStep = null;
          errorList.innerHTML = '';
          for (const [field, msg] of Object.entries(data.errors)) {
            const target = activeForm.querySelector(`[name="${field}"]`);
            if (target) {
              target.classList.add('user-invalid-fallback');
              syncAria(target);
              if (!firstTargetStep) {
                firstTargetStep = target.closest('.proposal-step[data-step]');
              }
            }
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.href = target ? `#${target.id}` : '#main-content';
            a.textContent = msg;
            li.appendChild(a);
            errorList.appendChild(li);
          }
          if (firstTargetStep && proposalSteps.length > 0) {
            showStep(Number(firstTargetStep.dataset.step), { focusHeading: false });
          }
          summary.hidden = false;
          summary.focus();
          sendAnalytics('form_error', { form_id: formType, error_code: 'server_validation' });
          return;
        }

        // Storage outage / 503 / 429 / 413 — preserve safe entries and offer fallback!
        if (serverFailBanner) {
          if (data.message) {
            serverFailBanner.textContent = `Submission not confirmed: ${data.message}`;
          }
          serverFailBanner.hidden = false;
          serverFailBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        sendAnalytics('form_error', { form_id: formType, error_code: `http_${res.status}` });
      } catch (err) {
        if (serverFailBanner) {
          if (err?.message) {
            serverFailBanner.textContent = `Submission not confirmed: ${err.message}`;
          }
          serverFailBanner.hidden = false;
          serverFailBanner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = submitBtn.dataset.origText || 'Submit';
          submitBtn.classList.remove('btn--loading');
          submitBtn.removeAttribute('aria-busy');
        }
      }
    });
  }

  // Smart Search (PRD v1.0 §4.2): instant results from /api/search. Without JavaScript, or if the
  // request fails, the form submits normally to the /search/ page, which shows the same results.
  for (const box of document.querySelectorAll('[data-smart-search]')) {
    const form = box.querySelector('form');
    const input = form && form.querySelector('input[name="q"]');
    const out = box.querySelector('[data-search-results]');
    if (!form || !input || !out || typeof fetch !== 'function') continue;
    let seq = 0;
    let timer = null;
    let lastQuery = input.value.trim();

    const run = async (query, { fromSubmit = false } = {}) => {
      const q = query.trim();
      if (!q) {
        out.innerHTML = '';
        out.removeAttribute('aria-busy');
        box.classList.remove('is-loading');
        lastQuery = '';
        return;
      }
      if (q === lastQuery && out.innerHTML && !fromSubmit) return;
      lastQuery = q;
      const mine = ++seq;
      out.setAttribute('aria-busy', 'true');
      box.classList.add('is-loading');
      if (!out.innerHTML) out.innerHTML = '<p class="search-results__status"><span class="spinner" aria-hidden="true"></span>Searching our services&hellip;</p>';
      try {
        const res = await fetch('/api/search?q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
        const data = await res.json().catch(() => ({}));
        if (mine !== seq) return; // a newer search is on its way
        if (!res.ok || !data.ok) throw new Error(data.message || 'Search is unavailable right now.');
        out.innerHTML = data.html || '';
      } catch (err) {
        if (mine !== seq) return;
        if (fromSubmit) {
          form.submit(); // fall back to the full results page
          return;
        }
        out.innerHTML = '<p class="search-results__status">' + (err && err.message ? err.message.replace(/[<>&]/g, '') : 'Search is unavailable right now.') + ' <a href="/search/?q=' + encodeURIComponent(q) + '">Open search results</a></p>';
      } finally {
        if (mine === seq) { out.removeAttribute('aria-busy'); box.classList.remove('is-loading'); }
      }
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(timer);
      run(input.value, { fromSubmit: true });
    });
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { run(''); return; }
      if (q.length < 3) return;
      timer = setTimeout(() => run(q), 350);
    });
    box.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-search-suggestion]');
      if (!chip || !box.contains(chip)) return;
      e.preventDefault();
      input.value = chip.dataset.searchSuggestion || chip.textContent;
      clearTimeout(timer);
      run(input.value, { fromSubmit: true });
      input.focus();
    });
  }

})();
