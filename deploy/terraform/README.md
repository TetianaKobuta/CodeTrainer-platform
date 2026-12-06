# Розгортання CodeTrainer в Azure за допомогою Terraform

Скрипти створюють групу ресурсів, віртуальну мережу, публічну IP-адресу з DNS-іменем,
групу безпеки (порти 22, 80, 443) і віртуальну машину Ubuntu 24.04. Під час першого
запуску машина клонує репозиторій і виконує `deploy/azure/setup.sh`.

```bash
az login
cp terraform.tfvars.example terraform.tfvars   # заповнити значення
terraform init
terraform plan
terraform apply
```

Встановлення триває 10-15 хвилин після `terraform apply`; журнал на сервері:
`/var/log/codetrainer-setup.log`. Видалення всіх ресурсів: `terraform destroy`.

Увага: віртуальна машина в Azure платна (оплачується з кредитів підписки).
Після демонстрації виконайте `terraform destroy`.
