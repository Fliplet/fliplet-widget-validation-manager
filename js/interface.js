var widgetInstanceId = $('[data-widget-id]').data('widget-id');
var data = Fliplet.Widget.getData(widgetInstanceId) || {};

var $expireTimeoutSettings = $('.expire-timeout-settings');
var $emailSettings = $('.email-settings');
var $smsSettings = $('.sms-settings');

var defaultEmailTemplate = $('#email-template-default').html();
var defaultEmailSettings = {
  subject: 'Verify your email address',
  html: defaultEmailTemplate,
  to: []
};

var defaultSmsTemplate = 'Your code: {{ code }} (it will expire in {{ expireDescription }})';

// The API caps verification codes at 10 minutes, whatever is saved here
var defaultExpireTimeout = 10;
var maxExpireTimeout = 10;
var dataSource;
var emailTemplateChanged = false;
var expireTimeoutToSave;

var emailProvider;

if (!data.isPublicApp) {
  $('.custom-domains').removeClass('disabled');
  $('#custom-domains-alert').addClass('hidden');
}

Fliplet.Widget.onCancelRequest(function() {
  emailProvider.close();
  emailProvider = null;

  Fliplet.Widget.toggleCancelButton(true);
  Fliplet.Widget.resetSaveButtonLabel();
});

Fliplet.Widget.onSaveRequest(function() {
  if (!dataSource || dataSource.value === null) {
    return Fliplet.Widget.save({});
  }

  if (emailProvider) {
    return emailProvider.forwardSaveRequest();
  }

  if (!validateExpireTimeout()) {
    return;
  }

  // Checked here because the data source provider closes once it has saved,
  // so the save can't be stopped and retried after that
  expireTimeoutToSave = getExpireTimeout();

  return dsQueryProvider.forwardSaveRequest();
});

// Set current data source and fill in fields

function selectDataSource(ds) {
  dataSource = ds;
  emailTemplateChanged = false;

  var sms = dataSource.definition && dataSource.definition.validation && dataSource.definition.validation.sms || {};
  var email = dataSource.definition && dataSource.definition.validation && dataSource.definition.validation.email || {};

  if (data.type === 'email') {
    setExpireTimeout(email.expire || defaultExpireTimeout);
  } else if (data.type === 'sms') {
    setExpireTimeout(sms.expire || defaultExpireTimeout);
  }

  $('#sms-template').val(sms.template || defaultSmsTemplate);

  if (email.domain) {
    $('#email-domain').prop('checked', true).trigger('change');
    $('#email-domains').val(email.domains.join(', '));
  }

  Fliplet.Widget.autosize();
}

function clampExpireTimeout(value) {
  var minutes = parseInt(value, 10);

  if (!minutes || minutes < 1) {
    return defaultExpireTimeout;
  }

  return Math.min(minutes, maxExpireTimeout);
}

// Older settings can hold longer periods (e.g. 2880), shown as the 10-minute cap
function setExpireTimeout(value) {
  $('#expire-timeout').val(clampExpireTimeout(value));
  toggleExpireTimeoutError(false);
}

// Returns the minutes typed, or null unless it is a whole number from 1 to 10
function getExpireTimeout() {
  var value = String($('#expire-timeout').val() || '').trim();

  if (!/^\d+$/.test(value)) {
    return null;
  }

  var minutes = parseInt(value, 10);

  return minutes >= 1 && minutes <= maxExpireTimeout ? minutes : null;
}

function toggleExpireTimeoutError(show) {
  $expireTimeoutSettings.toggleClass('has-error', show);
  $('.expire-timeout-error').toggleClass('hidden', !show);
  Fliplet.Widget.autosize();
}

function resetSaveButtonLabel() {
  if (typeof Fliplet.Widget.resetSaveButtonLabel === 'function') {
    Fliplet.Widget.resetSaveButtonLabel();
  }
}

function blockSaveForExpireTimeout() {
  toggleExpireTimeoutError(true);
  resetSaveButtonLabel();
}

function validateExpireTimeout() {
  if (getExpireTimeout() === null) {
    blockSaveForExpireTimeout();

    return false;
  }

  toggleExpireTimeoutError(false);

  return true;
}

var dsQueryData = {};

switch (data.type) {
  case 'sms':
    dsQueryData = {
      settings: {
        dataSourceTitle: 'User list data source',
        default: {
          name: 'User data for ' + Fliplet.Env.get('appName')
        },
        filters: false,
        columns: [{
          key: 'smsMatch',
          label: 'Select the column with the email address',
          type: 'single'
        },
        {
          key: 'smsTo',
          label: 'Select the column with the phone number (where the SMS will be sent to)',
          type: 'single'
        }]
      },
      result: data.dataSourceQuery
    };
    break;

  case 'email':
  default:
    dsQueryData = {
      settings: {
        dataSourceTitle: 'User list data source',
        default: {
          name: 'User data for ' + Fliplet.Env.get('appName')
        },
        filters: false,
        columns: [{
          key: 'emailMatch',
          label: 'Select the column with the email address',
          type: 'single'
        }]
      },
      result: data.dataSourceQuery
    };
    break;
}

// Open data source query provider inline
var dsQueryProvider = Fliplet.Widget.open('com.fliplet.data-source-query', {
  selector: '.data-source-query-provider',
  data: dsQueryData,
  onEvent: function(event, data) {
    if (event === 'data-source-changed') {
      selectDataSource(data);

      return true; // Stop propagation up to studio or parent components
    }
  }
});

dsQueryProvider.then(function onForwardDsQueryProvider(result) {
  // If there is no data source just save it although not valid config
  if (!dataSource) {
    Fliplet.Widget.save();
  }

  var expire = expireTimeoutToSave;

  // Merge into the definition as it is now, not as it was when this screen opened,
  // so settings saved elsewhere in the meantime are kept
  Fliplet.DataSources.getById(result.data.dataSourceId, { cache: false, attributes: 'definition' })
    .then(function(freshDataSource) {
      var definition = freshDataSource.definition || {};
      var validation = definition.validation || {};

      // Let's update only the selected verification type on the datasurce settings,
      // keeping what this screen doesn't show (e.g. allowedCountries, whitelistedOnly)
      switch (data.type) {
        case 'sms':
          validation.sms = Object.assign({}, validation.sms, {
            toColumn: result.data.columns.smsTo,
            matchColumn: result.data.columns.smsMatch,
            template: $('#sms-template').val(),
            expire: expire
          });
          break;

        case 'email':
          // Domains should be comma separated
          var domains = [];
          var domain = !data.isPublicApp ? $('#email-domain').is(':checked') : false;
          var domainsString = !data.isPublicApp ? $('#email-domains').val().trim() : '';

          if (domainsString) {
            domains = domainsString.split(',').map(function(domain) {
              return domain.trim();
            });
          }

          var template = validation.email ? validation.email.template : defaultEmailSettings;

          if (emailTemplateChanged) {
            template = dataSource.definition.validation.email.template;
          }

          validation.email = Object.assign({}, validation.email, {
            toColumn: result.data.columns.emailMatch,
            matchColumn: result.data.columns.emailMatch,
            template: template,
            expire: expire,
            domain: domain,
            domains: domains
          });
          break;
        default:
          break;
      }

      // The API replaces the whole definition, so send back the rest of it too
      var options = {
        id: result.data.dataSourceId,
        definition: Object.assign({}, definition, { validation: validation })
      };

      return Fliplet.DataSources.update(options);
    })
    .then(function() {
      data.dataSourceQuery = result.data;

      // Save
      return Fliplet.Widget.save(data);
    })
    .catch(function(error) {
      var fallbackMessage = 'Your settings could not be saved.';

      // The data source provider has closed by now, so saving again needs the settings reopened
      Fliplet.Modal.alert({
        message: (Fliplet.parseError(error, fallbackMessage) || fallbackMessage) + ' Close and reopen these settings to try again.'
      });

      resetSaveButtonLabel();
    });
});

// Click to edit email template should open email provider
$('.show-email-provider').on('click', function() {
  if (!dataSource || dataSource.value === null) {
    Fliplet.Modal.alert({
      message: 'Please select a data source to configure email template'
    });

    return;
  }

  var emailProviderData = Fliplet.Utils.get(dataSource, 'definition.validation.email.template', defaultEmailSettings);

  emailProviderData.options = {
    usage: {
      code: 'Insert the verification code <strong>(Required)</strong>',
      appName: 'Insert your app name',
      organisationName: 'insert your organisation name',
      expireDescription: 'Insert the expiration time of the verification code'
    },
    hideTo: true,
    hideBCC: true,
    hideCC: true
  };

  emailProvider = Fliplet.Widget.open('com.fliplet.email-provider', {
    data: emailProviderData
  });

  Fliplet.Widget.toggleCancelButton(false);

  Fliplet.Studio.emit('widget-save-label-update', {
    text: 'Save'
  });

  emailProvider.then(function onForwardEmailProvider(result) {
    emailProvider = null;

    var dataSourceTemplate = Fliplet.Utils.get(dataSource, 'definition.validation.email.template', false);

    if (dataSourceTemplate) {
      dataSource.definition.validation.email.template = result.data;
      emailTemplateChanged = true;
    }

    Fliplet.Widget.autosize();
    Fliplet.Studio.emit('widget-save-label-update', {
      text: 'Save & Close'
    });
  });
});

$('#email-domain').on('change', function() {
  if ($(this).is(':checked')) {
    $('.email-domains-input').removeClass('hidden');
  } else {
    $('.email-domains-input').addClass('hidden');
  }

  Fliplet.Widget.autosize();
});

// Preveting entering invalid values in the expiration input
$('#expire-timeout').on('keydown', function(event) {
  return event.keyCode === 8 || /[0-9]+/.test(event.key);
});

$('#expire-timeout').on('input change', function() {
  if (getExpireTimeout() !== null) {
    toggleExpireTimeoutError(false);
  }
});

// Open the billing section in the app settings overlay
$('.upgrade-plan').on('click', function() {
  Fliplet.Studio.emit('overlay', {
    name: 'app-settings',
    options: {
      size: 'large',
      title: 'App Settings',
      appId: Fliplet.Env.get('appId'),
      section: 'appBilling',
      helpLink: 'https://help.fliplet.com/app-settings/'
    }
  });

  Fliplet.Studio.emit('track-event', {
    category: 'app_billing',
    action: 'open_overlay',
    context: 'email_validation_component'
  });
});

// Initialize data.
if (data.type === 'sms') {
  $smsSettings.removeClass('hidden');
} else {
  $emailSettings.removeClass('hidden');
}

$expireTimeoutSettings.removeClass('hidden');
