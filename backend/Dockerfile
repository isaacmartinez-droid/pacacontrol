# API de ControlShop. Construir desde la carpeta backend/:
#   docker build -t controlshop-api .
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api

# Imagen mínima: sin shell ni gestor de paquetes, usuario sin privilegios.
# Los certificados vienen incluidos (para descargar las llaves JWKS) y las zonas
# horarias van dentro del binario (time/tzdata).
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/api /api
ENV API_ADDR=:8080
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/api"]
